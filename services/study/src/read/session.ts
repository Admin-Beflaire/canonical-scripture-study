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
  type ByKey,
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
  /** The release's prepared passage lookup outputs (P13), from its index summary. */
  lookups: LookupOutput[];
}
export interface LookupOutput {
  source: string;
  id: string;
  /** Reader orders the output covers, inclusive. */
  first: number;
  last: number;
}
export type QueryResult = {rows: Record<string, unknown>[]; more: boolean};

const MAX_CACHED_QUERIES = 32;
const CACHE_ENTRY_BYTES = 64 * 1024;
const STABLE_CACHE_BYTES = 1024 * 1024;

/** Rows per key that hold across releases (rows of an unchanged output), least recently used
 *  first out, within a byte allowance. */
class StableRows {
  readonly #entries = new Map<string, string>();
  #bytes = 0;
  get(key: string): string | undefined {
    const body = this.#entries.get(key);
    if (body !== undefined) {
      this.#entries.delete(key);
      this.#entries.set(key, body);
    }
    return body;
  }
  set(key: string, body: string) {
    const size = utf8Length(key) + utf8Length(body);
    if (size > CACHE_ENTRY_BYTES || this.#entries.has(key)) return;
    for (const [old, kept] of this.#entries) {
      if (this.#bytes + size <= STABLE_CACHE_BYTES) break;
      this.#entries.delete(old);
      this.#bytes -= utf8Length(old) + utf8Length(kept);
    }
    this.#entries.set(key, body);
    this.#bytes += size;
  }
}

/** The lookup outputs the current-release read lists; an entry of another shape is not used. */
function lookupOutputs(raw: string | null): LookupOutput[] {
  let entries: unknown;
  try {
    entries = JSON.parse(raw ?? '[]');
  } catch {
    entries = [];
  }
  return (Array.isArray(entries) ? entries : []).flatMap((entry: unknown) =>
    Array.isArray(entry) &&
    typeof entry[0] === 'string' &&
    typeof entry[1] === 'string' &&
    Number.isSafeInteger(entry[2]) &&
    Number.isSafeInteger(entry[3])
      ? [{source: entry[0], id: entry[1], first: entry[2], last: entry[3]}]
      : [],
  );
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
  (SELECT json_group_array(json_array(i.source_revision_id, json_extract(j.value, '$.id'),
      json_extract(j.value, '$.first'), json_extract(j.value, '$.last')))
    FROM release_index_summary i CROSS JOIN json_each(i.outputs_json) j
    WHERE i.release_id = s.current_release_id AND i.capability = 'passage_lookup') AS lookups_json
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
  byKey?: ByKey;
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
      lookups_json: string | null;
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
      lookups: lookupOutputs(row.lookups_json),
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

  /** Cache first, then use a D1 call if available. A null result means the caller can continue later. */
  async queryIfAvailable<N extends QueryName>(
    name: N,
    input: QueryInput<N>,
  ): Promise<QueryResult | null> {
    const declaration = declared(name);
    if (declaration.byKey)
      throw new ReadError('invalid_request', 'This query is read by key');
    // One mapping page must also fit the bounded span lookup used to fetch its targets.
    const limit =
      name === 'literary_contexts'
        ? 1
        : name === 'reader_mappings'
          ? Math.min(this.budget.limits.rowsPerQuery, 20)
          : this.budget.limits.rowsPerQuery;
    const values = [
      this.release.id,
      ...declaration.params(input ?? {}),
      limit + 1,
    ];
    const cache = this.#cache;
    const key = JSON.stringify([name, ...values]);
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
  /** Rows of a query read by key (`byKey`), whose rows never change: a key held in the
   *  cross-release cache costs nothing; the others, at most `maxKeys`, are read in one D1 call
   *  and cached per key. A key the row limit may have cut off is neither cached nor returned,
   *  so the caller treats it as unanswered. Null when a key is not held and the allowance is used. */
  async queryByKey<N extends QueryName>(
    name: N,
    keys: unknown[],
  ): Promise<Record<string, unknown>[] | null> {
    const declaration = declared(name);
    if (!declaration.byKey)
      throw new ReadError('invalid_request', 'This query is not read by key');
    const {maxKeys, keyOf} = declaration.byKey;
    const cacheKey = (key: unknown) => JSON.stringify([name, key]);
    const rows: Record<string, unknown>[] = [];
    const missing: unknown[] = [];
    for (const key of keys) {
      const held = this.#stable.get(cacheKey(key));
      if (held === undefined) missing.push(key);
      else rows.push(...(JSON.parse(held) as Record<string, unknown>[]));
    }
    this.budget.recordCache(!missing.length);
    if (!missing.length) return rows;
    if (!this.budget.canQuery()) return null;
    const read = missing.slice(0, maxKeys);
    const limit = this.budget.limits.rowsPerQuery;
    const found = await run<Record<string, unknown>>(
      this.#db,
      this.budget,
      declaration.sql,
      [this.release.id, ...declaration.params({keys: read}), limit + 1],
    );
    const more = found.length > limit;
    const got = found.slice(0, limit);
    const byKey = new Map(read.map(key => [cacheKey(key), [] as typeof got]));
    for (const row of got) byKey.get(cacheKey(keyOf(row)))?.push(row);
    const last = got.length ? cacheKey(keyOf(got.at(-1)!)) : null;
    for (const [key, list] of byKey) {
      // Past the row limit, only a key with rows before the last row's key is complete.
      if (more && (!list.length || key === last)) continue;
      this.#stable.set(key, JSON.stringify(list));
      rows.push(...list);
    }
    return rows;
  }
}
