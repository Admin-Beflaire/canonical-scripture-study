import {reportError} from '../../../../packages/shared/src/error-record.ts';
import type {
  D1ReadDatabase,
  R2ReadBucket,
  StudyReadEnvironment,
} from './bindings.ts';
import {RequestBudget, limitsFor, type BudgetLimits} from './budget.ts';
import {
  QUERIES,
  isQueryName,
  type QueryInput,
  type QueryName,
} from './queries.ts';
import {ReadError} from './states.ts';
import {utf8Length} from './bytes.ts';
import readerCatalogue from '../../../../schemas/reader-references/nrsva-1.json' with {type: 'json'};

/** Release formats this Study reads. A release recording another version is not read. */
export const SUPPORTED_SCHEMA_VERSIONS: Readonly<
  Record<string, readonly string[]>
> = Object.freeze({
  evidence_records: ['1'],
  native_reference: ['1'],
  index_manifest: ['2'],
  reader_scheme_version: [readerCatalogue.reader_scheme_version],
});

export interface CurrentRelease {
  id: string;
  schema_versions: Record<string, string>;
  /** The release stores its index summary (migration 0015); an older release keeps the full scan. */
  index_summary: boolean;
  /** The release selects prepared passage lookup outputs (P13). */
  lookups: boolean;
}
export type QueryResult = {rows: Record<string, unknown>[]; more: boolean};

const MAX_CACHED_QUERIES = 32;
const CACHE_ENTRY_BYTES = 64 * 1024;
const STABLE_CACHE_BYTES = 1024 * 1024;

/** Rows per key that hold across releases (rows of an unchanged output), least recently used
 *  first out, within a byte allowance. Each key belongs to a group (such as one reader order),
 *  so a caller can name the keys it holds for that group. */
class StableRows {
  readonly #entries = new Map<string, {group: string; body: string}>();
  readonly #groups = new Map<string, Set<string>>();
  #bytes = 0;
  get(key: string): string | undefined {
    const entry = this.#entries.get(key);
    if (entry) {
      this.#entries.delete(key);
      this.#entries.set(key, entry);
    }
    return entry?.body;
  }
  keys(group: string): string[] {
    return [...(this.#groups.get(group) ?? [])];
  }
  set(group: string, key: string, body: string) {
    const size = utf8Length(key) + utf8Length(body);
    if (size > CACHE_ENTRY_BYTES || this.#entries.has(key)) return;
    for (const old of this.#entries.keys()) {
      if (this.#bytes + size <= STABLE_CACHE_BYTES) break;
      this.#drop(old);
    }
    this.#entries.set(key, {group, body});
    this.#groups.set(group, (this.#groups.get(group) ?? new Set()).add(key));
    this.#bytes += size;
  }
  #drop(key: string) {
    const entry = this.#entries.get(key)!;
    this.#entries.delete(key);
    this.#groups.get(entry.group)?.delete(key);
    this.#bytes -= utf8Length(key) + utf8Length(entry.body);
  }
}

/** Each binding keeps the last observed release's immutable results in this Worker instance,
 *  and rows per key that hold across releases in `stable`.
 *  Store serialized results so a caller cannot mutate a later request's evidence. */
const READ_CACHES = new WeakMap<
  D1ReadDatabase,
  {releaseId: string; results: Map<string, string>; stable: StableRows}
>();

const CURRENT = `SELECT s.current_release_id AS release_id, r.schema_versions_json,
  EXISTS (SELECT 1 FROM release_index_summary i WHERE i.release_id = s.current_release_id) AS index_summary,
  EXISTS (SELECT 1 FROM release_index_summary i
    WHERE i.release_id = s.current_release_id AND i.capability = 'passage_lookup') AS lookups
FROM release_selection s LEFT JOIN releases r ON r.id = s.current_release_id
WHERE s.singleton_id = 1`;

const READ_ONLY = /^\s*(SELECT|WITH)\b/i;

function checkVersions(raw: unknown): Record<string, string> {
  let versions: unknown;
  try {
    versions = typeof raw === 'string' ? JSON.parse(raw) : undefined;
  } catch {
    versions = undefined;
  }
  if (!versions || typeof versions !== 'object' || Array.isArray(versions))
    throw new ReadError(
      'incompatible_release',
      'The current release has no readable format record',
    );
  const record = versions as Record<string, unknown>;
  if (record.evidence_records === undefined)
    throw new ReadError(
      'incompatible_release',
      'The current release has no evidence format',
    );
  for (const [name, supported] of Object.entries(SUPPORTED_SCHEMA_VERSIONS)) {
    if (record[name] !== undefined && !supported.includes(String(record[name])))
      throw new ReadError(
        'incompatible_release',
        `Unsupported ${name} format ${String(record[name])}`,
      );
  }
  return Object.fromEntries(
    Object.entries(record).map(([k, v]) => [k, String(v)]),
  );
}

async function run<T>(
  db: D1ReadDatabase,
  budget: RequestBudget,
  sql: string,
  values: unknown[],
): Promise<T[]> {
  if (!READ_ONLY.test(sql) || sql.includes(';'))
    throw new ReadError(
      'invalid_request',
      'Only fixed read statements are allowed',
    );
  budget.spendQuery();
  let result;
  try {
    result = await db
      .prepare(sql)
      .bind(...values)
      .all<T>();
  } catch (error) {
    reportError(error, {
      tool: 'study',
      stage: 'd1_read',
      code: 'temporary_failure',
    });
    throw new ReadError('temporary_failure', 'Data read failed');
  }
  budget.recordRows(result.meta?.rows_read ?? 0);
  return result.results;
}

type Declared = {
  sql: string;
  params(input: unknown): unknown[];
};
function declared(name: QueryName): Declared {
  if (!isQueryName(name))
    throw new ReadError('invalid_request', 'Unknown query');
  return QUERIES[name] as Declared;
}

/** One request's read context: the current release, read once, and its allowance.
 *  Holds the bindings privately; callers reach D1 only through `query`. */
export class ReadSession {
  readonly #db: D1ReadDatabase;
  readonly #cache: Map<string, string>;
  readonly #stable: StableRows;
  readonly objects: R2ReadBucket;
  readonly budget: RequestBudget;
  readonly release: CurrentRelease;
  private constructor(
    db: D1ReadDatabase,
    objects: R2ReadBucket,
    budget: RequestBudget,
    release: CurrentRelease,
  ) {
    this.#db = db;
    this.objects = objects;
    this.budget = budget;
    this.release = release;
    const cached = READ_CACHES.get(db);
    this.#cache = cached?.releaseId === release.id ? cached.results : new Map();
    this.#stable = cached?.stable ?? new StableRows();
    if (cached?.releaseId !== release.id)
      READ_CACHES.set(db, {
        releaseId: release.id,
        results: this.#cache,
        stable: this.#stable,
      });
  }

  /** Reads `release_selection.current_release_id` once. Never falls back to previous. */
  static async open(
    env: StudyReadEnvironment,
    limits: BudgetLimits = limitsFor(env),
  ): Promise<ReadSession> {
    const budget = new RequestBudget(limits);
    const rows = await run<{
      release_id: string | null;
      schema_versions_json: string | null;
      index_summary: number;
      lookups: number;
    }>(env.DATA_DB, budget, CURRENT, []);
    const row = rows[0];
    if (!row || row.release_id === null)
      throw new ReadError(
        'no_current_release',
        'No release is currently selected',
      );
    if (row.schema_versions_json === null)
      throw new ReadError(
        'incompatible_release',
        'The selected release record is missing',
      );
    return new ReadSession(env.DATA_DB, env.PRIVATE_OBJECTS, budget, {
      id: row.release_id,
      schema_versions: checkVersions(row.schema_versions_json),
      index_summary: row.index_summary === 1,
      lookups: row.lookups === 1,
    });
  }

  /** Runs one allowlisted query for the current release. Returns at most `rowsPerQuery`
   *  rows and whether more remain. Cache hits spend no D1 allowance. */
  async query<N extends QueryName>(
    name: N,
    input: QueryInput<N>,
  ): Promise<QueryResult> {
    const result = await this.queryIfAvailable(name, input);
    if (result === null)
      throw new ReadError('budget', 'D1 query allowance used');
    return result;
  }

  /** The row limit, bound values and cache key of one allowlisted query for this release. */
  #statement<N extends QueryName>(name: N, input: QueryInput<N>) {
    // One mapping page must also fit the bounded span lookup used to fetch its targets.
    const limit =
      name === 'literary_contexts'
        ? 1
        : name === 'reader_mappings'
          ? Math.min(this.budget.limits.rowsPerQuery, 20)
          : this.budget.limits.rowsPerQuery;
    const values = [
      this.release.id,
      ...declared(name).params(input ?? {}),
      limit + 1,
    ];
    return {limit, values, key: JSON.stringify([name, ...values])};
  }

  /** The result this release already cached for the query, without a D1 call; else undefined. */
  cached<N extends QueryName>(
    name: N,
    input: QueryInput<N>,
  ): QueryResult | undefined {
    const body = this.#cache.get(this.#statement(name, input).key);
    if (body === undefined) return undefined;
    this.budget.recordCache(true);
    return JSON.parse(body) as QueryResult;
  }

  /** Cache first, then use a D1 call if available. A null result means the caller can continue later. */
  async queryIfAvailable<N extends QueryName>(
    name: N,
    input: QueryInput<N>,
  ): Promise<QueryResult | null> {
    const declaration = declared(name);
    const {limit, values, key} = this.#statement(name, input);
    const cache = this.#cache;
    const cached = cache.get(key);
    if (cached !== undefined) {
      cache.delete(key);
      cache.set(key, cached);
      this.budget.recordCache(true);
      return JSON.parse(cached) as QueryResult;
    }

    if (!this.budget.canQuery()) return null;
    this.budget.recordCache(false);
    const rows = await run<Record<string, unknown>>(
      this.#db,
      this.budget,
      declaration.sql,
      values,
    );
    const result = {rows: rows.slice(0, limit), more: rows.length > limit};
    const body = JSON.stringify(result);
    if (
      key.length + body.length <= CACHE_ENTRY_BYTES &&
      utf8Length(key) + utf8Length(body) <= CACHE_ENTRY_BYTES
    ) {
      cache.delete(key);
      if (cache.size >= MAX_CACHED_QUERIES)
        cache.delete(cache.keys().next().value!);
      cache.set(key, body);
    }
    return result;
  }
  /** Keys of `name` kept across releases for one group, as the caller sent them. Rows of a
   *  prepared output never change (decision 0022); the current selection still decides
   *  whether a kept key may be used, so a caller confirms them with its query. */
  heldKeys(name: QueryName, group: unknown): unknown[] {
    return this.#stable
      .keys(JSON.stringify([name, group]))
      .map(key => (JSON.parse(key) as [string, unknown])[1]);
  }

  /** The rows kept for one key, or undefined. */
  heldRows(
    name: QueryName,
    key: unknown,
  ): Record<string, unknown>[] | undefined {
    const body = this.#stable.get(JSON.stringify([name, key]));
    return body === undefined
      ? undefined
      : (JSON.parse(body) as Record<string, unknown>[]);
  }

  /** Keeps the complete rows of one key across releases. */
  keepRows(
    name: QueryName,
    group: unknown,
    key: unknown,
    rows: Record<string, unknown>[],
  ) {
    this.#stable.set(
      JSON.stringify([name, group]),
      JSON.stringify([name, key]),
      JSON.stringify(rows),
    );
  }
}
