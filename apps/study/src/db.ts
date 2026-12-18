/**
 * The only D1 access of Study (Study MCP §2.12): the fixed lookup statements of
 * D1 §2.9, bound parameters only, run as one batch with one immediate retry.
 */
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {StudyError, type Call} from './context.ts';

export const STATEMENTS = LOOKUPS;
export type Lookup = keyof typeof STATEMENTS;
export type Row = Record<string, unknown>;
type Param = string | number | null;

const ERROR_NAMES = ['TypeError', 'SyntaxError', 'RangeError', 'Error'];

/** A recognized category of a provider error, never its text. */
export function errorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const d1 = /\b(D1_[A-Z_]{1,40})\b/.exec(message)?.[1];
  if (d1) return d1;
  const name = error instanceof Error ? error.name : '';
  return ERROR_NAMES.includes(name) ? name : 'unrecognized error';
}

/** D1's refusal for a plan limit, such as the daily rows-read limit on Workers Free. */
const isLimit = (error: unknown) =>
  error instanceof Error &&
  /limit/i.test(error.message) &&
  /exceed/i.test(error.message);

/** Run a read once more after a failure; a plan limit is not retried. */
export async function retried<T>(
  stage: string,
  read: () => Promise<T>,
): Promise<T> {
  let failure: unknown;
  for (let attempt = 0; attempt < 2; attempt++)
    try {
      return await read();
    } catch (error) {
      if (error instanceof StudyError) throw error;
      failure = error;
      if (isLimit(error))
        throw new StudyError(
          'limit',
          'the database refused the read for a plan limit; reads resume after the daily reset at 00:00 UTC',
          {stage, reason: 'plan limit'},
        );
    }
  throw new StudyError(
    'provider',
    `${stage} failed after one retry (${errorCategory(failure)})`,
    {stage, reason: errorCategory(failure)},
  );
}

/** Run the given lookups on one database as one batch; returns their rows in order. */
export async function lookups(
  call: Call,
  db: 'text' | 'saids',
  statements: readonly [Lookup, Param[]][],
): Promise<Row[][]> {
  if (!statements.length) return [];
  const binding = call.deps[db];
  const results = await retried(`d1 ${db}`, () =>
    binding.batch(
      statements.map(([name, params]) =>
        binding.prepare(STATEMENTS[name]).bind(...params),
      ),
    ),
  );
  call.stats.d1++;
  return results.map(result => {
    call.stats.rows += Number(result.meta?.rows_read ?? 0);
    return (result.results ?? []) as Row[];
  });
}

/** A source filter for `?1`: the identifiers as a JSON array, or null for all. */
export const idFilter = (ids?: readonly string[]) =>
  ids ? JSON.stringify(ids) : null;
