import type {StudyReadEnvironment} from './bindings.ts';
import {ReadError} from './states.ts';

/** Per-request read allowance: every query, context read and search page of one request
 *  draws from the same allowance. */
export interface BudgetLimits {
  d1Calls: number; // D1 queries before the closing basis check
  r2Reads: number; // R2 range reads
  pageBytes: number; // largest single R2 range read
  r2Bytes: number; // all R2 bytes read in this request
  resultBytes: number; // encoded evidence returned in one batch
  rowsPerQuery: number; // LIMIT on a paged D1 query
}

/** One allowance for every request kind; platform caps apply in limitsFor. */
const STARTING: Readonly<BudgetLimits> = Object.freeze({
  d1Calls: 20,
  r2Reads: 18,
  pageBytes: 65536,
  r2Bytes: 262144,
  resultBytes: 16384,
  rowsPerQuery: 200,
});

function configured(value: string | number | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** Platform owns the configured caps; Study never exceeds them nor its own starting budget.
 *  A malformed configured value fails closed. */
export function limitsFor(env: Partial<StudyReadEnvironment>): BudgetLimits {
  const raw = [
    env.MAX_PAGE_BYTES,
    env.REQUEST_BYTES,
    env.MAX_D1_CALLS,
    env.MAX_SUBREQUESTS,
  ];
  if (
    raw.some(
      value =>
        value !== undefined && value !== '' && configured(value) === undefined,
    )
  )
    throw new ReadError('temporary_failure', 'Invalid configured read limits');
  const [page, request, d1, subrequests] = raw.map(configured);
  // One call of every configured cap is kept for the closing basis check.
  const calls = Math.min(d1 ?? Infinity, subrequests ?? Infinity) - 1;
  const d1Calls = Math.min(STARTING.d1Calls, calls);
  const r2Reads = Math.min(
    STARTING.r2Reads,
    Math.max(0, (subrequests ?? Infinity) - d1Calls - 1),
  );
  const r2Bytes = Math.min(STARTING.r2Bytes, request ?? Infinity);
  return {
    ...STARTING,
    d1Calls,
    r2Reads,
    r2Bytes,
    pageBytes: Math.min(STARTING.pageBytes, page ?? Infinity, r2Bytes),
  };
}

export interface BudgetUsage {
  d1Calls: number;
  d1RowsRead: number;
  d1CacheHits: number;
  d1CacheMisses: number;
  r2Reads: number;
  r2Bytes: number;
  resultBytes: number;
}

/** Counts work before it happens so callers can stop and continue in another request. */
export class RequestBudget {
  private used: BudgetUsage = {
    d1Calls: 0,
    d1RowsRead: 0,
    d1CacheHits: 0,
    d1CacheMisses: 0,
    r2Reads: 0,
    r2Bytes: 0,
    resultBytes: 0,
  };
  readonly limits: BudgetLimits;
  constructor(limits: BudgetLimits) {
    this.limits = limits;
  }

  canQuery(calls = 1) {
    return this.used.d1Calls + calls <= this.limits.d1Calls;
  }
  canRead(bytes: number) {
    return (
      Number.isSafeInteger(bytes) &&
      bytes >= 0 &&
      bytes <= this.limits.pageBytes &&
      this.used.r2Reads + 1 <= this.limits.r2Reads &&
      this.used.r2Bytes + bytes <= this.limits.r2Bytes
    );
  }
  canReturn(bytes: number) {
    return this.used.resultBytes + bytes <= this.limits.resultBytes;
  }

  spendQuery(rowsRead = 0) {
    if (!this.canQuery())
      throw new ReadError('budget', 'D1 query allowance used');
    this.used.d1Calls += 1;
    this.used.d1RowsRead += rowsRead;
  }
  recordRows(rowsRead: number) {
    this.used.d1RowsRead += rowsRead;
  }
  recordCache(hit: boolean) {
    this.used[hit ? 'd1CacheHits' : 'd1CacheMisses'] += 1;
  }
  spendRead(bytes: number) {
    if (!this.canRead(bytes))
      throw new ReadError('budget', 'R2 read allowance used');
    this.used.r2Reads += 1;
    this.used.r2Bytes += bytes;
  }
  spendResult(bytes: number) {
    if (!this.canReturn(bytes))
      throw new ReadError('budget', 'Result allowance used');
    this.used.resultBytes += bytes;
  }
  /** A retried request delivers one batch; its reads stay counted. */
  restart() {
    this.used.resultBytes = 0;
  }
  /** The closing basis check is always made. */
  spendCheck() {
    this.used.d1Calls += 1;
  }
  usage(): BudgetUsage {
    return {...this.used};
  }
}
