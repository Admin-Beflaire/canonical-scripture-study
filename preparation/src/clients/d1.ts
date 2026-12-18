/** D1 HTTP API and Workers API calls with the preparation token (Preparation §2.3, §2.2). */
import type {IndexDatabase, SqlValue} from '@css/contracts/src/data/index.ts';
import type {Sql} from '@css/control/tasks';
import type {Counters} from '../context.ts';
import {OpError} from '../errors.ts';
import {withRetry} from './retry.ts';

export interface Cloudflare {
  accountId: string;
  token: string;
  fetch?: typeof fetch;
  delays?: readonly number[];
}

interface Envelope<T> {
  success?: boolean;
  errors?: {code?: number; message?: string}[];
  result?: T;
}

const DAILY_LIMIT = /daily|exceeded.*limit|limit.*exceeded/i;

/** Provider error codes and a bounded reason; payload text is never returned. */
function refusal(
  what: string,
  status: number,
  body: Envelope<unknown> | null,
): OpError {
  const codes = (body?.errors ?? [])
    .map(e => e.code)
    .filter(Number.isSafeInteger)
    .slice(0, 4);
  const limit = (body?.errors ?? []).some(e =>
    DAILY_LIMIT.test(e.message ?? ''),
  );
  return new OpError(
    limit ? 'limit' : 'provider',
    `${what} refused (HTTP ${status}${codes.length ? ', codes ' + codes.join(' ') : ''})${limit ? ': provider daily limit' : ''}`,
  );
}

/** One Cloudflare API call with retries; returns `result` of a successful envelope. */
export async function cloudflare<T>(
  cf: Cloudflare,
  what: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const call = () =>
    (cf.fetch ?? fetch)(
      `https://api.cloudflare.com/client/v4/accounts/${cf.accountId}${path}`,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${cf.token}`,
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      },
    );
  let response: Response;
  try {
    // A daily-limit refusal is not retried.
    response = await withRetry(
      call,
      cf.delays,
      async r => r.status === 429 && DAILY_LIMIT.test(await r.clone().text()),
    );
  } catch {
    throw new OpError('provider', `${what}: network error after retries`);
  }
  const envelope = (await response
    .json()
    .catch(() => null)) as Envelope<T> | null;
  if (!response.ok || !envelope?.success)
    throw refusal(what, response.status, envelope);
  return envelope.result as T;
}

interface QueryResult {
  results?: Record<string, SqlValue>[];
  meta?: {changes?: number; rows_read?: number; rows_written?: number};
}

export type Database = IndexDatabase & Sql;

/** One database by ID; every call is one statement and counts its rows. */
export function database(
  cf: Cloudflare,
  id: string,
  counters: () => Counters,
): Database {
  const query = async (sql: string, params: readonly unknown[]) => {
    const [result] = await cloudflare<QueryResult[]>(
      cf,
      'D1 query',
      `/d1/database/${id}/query`,
      {sql, params},
    );
    const d1 = counters().d1;
    d1.calls++;
    d1.rows_read += result?.meta?.rows_read ?? 0;
    d1.rows_written += result?.meta?.rows_written ?? 0;
    return result ?? {};
  };
  return {
    async read(sql, params) {
      return (await query(sql, params)).results ?? [];
    },
    async write(sql, params) {
      await query(sql, params);
    },
    async run(sql, params) {
      return (await query(sql, params)).meta?.changes ?? 0;
    },
    async all<T>(sql: string, params: unknown[]) {
      return ((await query(sql, params)).results ?? []) as T[];
    },
  };
}
