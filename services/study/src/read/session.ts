import {reportError} from '../../../../packages/shared/src/error-record.ts';
import {BASIS} from './queries.ts';
import type {
  D1ReadDatabase,
  R2ReadBucket,
  StudyReadEnvironment,
  WordCache,
} from './bindings.ts';
import type {RequestBudget} from './budget.ts';
import {ReadError} from './states.ts';

export type Row = Record<string, unknown>;

const NAMED = /(?<![:\w]):([a-z_]+)/g;

/** D1 binds numbered parameters only, so the named parameters of the fixed statements are
 *  numbered here, in order of first use. */
export function positional(sql: string, params: Row) {
  const names: string[] = [];
  const text = sql.replace(NAMED, (_, name: string) => {
    if (!Object.hasOwn(params, name))
      throw new ReadError('invalid_request', `Missing parameter ${name}`);
    if (!names.includes(name)) names.push(name);
    return `?${names.indexOf(name) + 1}`;
  });
  return {text, values: names.map(name => params[name])};
}

/** One request's read context: its allowance, the bindings it may read through and the
 *  active basis of every scope it used. It holds no release and no older data. */
export class ReadSession {
  readonly #db: D1ReadDatabase;
  readonly objects: R2ReadBucket;
  readonly words: WordCache | null;
  readonly budget: RequestBudget;
  readonly used = new Map<string, {generation: number; basis: string}>();
  /** A scope was read on two bases, so the evidence cannot be combined. */
  #mixed = false;
  /** Bytes already fetched in this request, by object key. */
  readonly blocks = new Map<string, {offset: number; bytes: Uint8Array}[]>();

  constructor(env: StudyReadEnvironment, budget: RequestBudget) {
    this.#db = env.DATA_DB;
    this.objects = env.PRIVATE_OBJECTS;
    // Off unless configured on and bound: a disabled cache is never called.
    this.words =
      String(env.AID_KV_CACHE_ENABLED) === 'true'
        ? (env.VERIFIED_WORD_CACHE ?? null)
        : null;
    this.budget = budget;
  }

  /** Runs one fixed statement; a failed read is retryable, never an empty result. */
  async select(sql: string, params: Row): Promise<Row[]> {
    this.budget.spendQuery();
    return this.#all(sql, params);
  }

  async #all(sql: string, params: Row): Promise<Row[]> {
    const {text, values} = positional(sql, params);
    let result;
    try {
      result = await this.#db
        .prepare(text)
        .bind(...values)
        .all<Row>();
    } catch (error) {
      reportError(error, {
        tool: 'study',
        stage: 'd1_read',
        code: 'temporary_failure',
      });
      throw new ReadError('temporary_failure', 'Data read failed');
    }
    this.budget.recordRows(result.meta?.rows_read ?? 0);
    return result.results;
  }

  /** Remembers the first basis a result depends on; a later different one is a conflict. */
  note(scopeId: unknown, generation: unknown, basis: unknown) {
    const id = String(scopeId);
    const read = {generation: Number(generation), basis: String(basis)};
    const first = this.used.get(id);
    if (!first) this.used.set(id, read);
    else if (first.generation !== read.generation || first.basis !== read.basis)
      this.#mixed = true;
  }

  /** Whether every scope used is still on the basis it was read on. */
  async coherent(): Promise<boolean> {
    if (this.#mixed) return false;
    if (!this.used.size) return true;
    this.budget.spendCheck();
    const rows = await this.#all(BASIS, {
      scopes: JSON.stringify([...this.used.keys()]),
    });
    return (
      rows.length === this.used.size &&
      rows.every(row => {
        const seen = this.used.get(String(row.scope_id));
        return (
          seen?.basis === row.basis_digest &&
          seen?.generation === Number(row.generation)
        );
      })
    );
  }

  scopeBases() {
    return Object.fromEntries(
      [...this.used]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([id, {generation, basis}]) => [
          id,
          `${generation}:${basis.slice(0, 16)}`,
        ]),
    );
  }
}
