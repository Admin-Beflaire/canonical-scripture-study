import type {D1Database, D1Result, D1Statement} from './d1.ts';

type Stage =
  'scope_validation' | 'release_validation' | 'release_write' | 'cleanup';

class Counts {
  calls = 0;
  statements = 0;
  read = 0;
  written = 0;
  failed = 0;
  missing = 0;

  async query<T extends D1Result<unknown> | D1Result<unknown>[]>(
    work: () => Promise<T>,
    statements = 1,
  ): Promise<T> {
    this.calls++;
    this.statements += statements;
    try {
      const result = await work();
      for (const item of Array.isArray(result) ? result : [result]) {
        const {rows_read, rows_written} = item.meta;
        this.read += rows_read ?? 0;
        this.written += rows_written ?? 0;
        if (rows_read === undefined || rows_written === undefined)
          this.missing++;
      }
      return result;
    } catch (error) {
      this.failed++;
      throw error;
    }
  }
}

class MeasuredStatement implements D1Statement {
  readonly raw: D1Statement;
  private readonly counts: Counts;

  constructor(raw: D1Statement, counts: Counts) {
    this.raw = raw;
    this.counts = counts;
  }

  bind(...values: unknown[]): D1Statement {
    return new MeasuredStatement(this.raw.bind(...values), this.counts);
  }

  all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.counts.query(() => this.raw.all<T>());
  }

  /** Measured stages use first only for single-row key/aggregate queries or LIMIT 1.
   *  D1 first omits metadata; all returns the same row and the actual counters. */
  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return (await this.all<T>()).results[0] ?? null;
  }

  run(): Promise<D1Result<never>> {
    return this.counts.query(() => this.raw.run());
  }
}

/** Measure only the actual database work of one stage. Keep failed/missing metadata explicit:
 * a failed or interrupted call cannot supply its provider row counts. */
export async function measureD1<T>(
  db: D1Database,
  stage: Stage,
  work: (measured: D1Database) => Promise<T>,
  origin: 'interactive' | 'scheduled' = 'interactive',
): Promise<T> {
  const counts = new Counts();
  const start = Date.now();
  const measured: D1Database = {
    prepare: sql => new MeasuredStatement(db.prepare(sql), counts),
    batch: statements =>
      counts.query(
        () => db.batch(statements.map(item => (item as MeasuredStatement).raw)),
        statements.length,
      ),
  };
  let threw = false;
  try {
    return await work(measured);
  } catch (error) {
    threw = true;
    throw error;
  } finally {
    console.log({
      event: 'control_d1_stage',
      stage,
      origin,
      d1_calls: counts.calls,
      d1_statements: counts.statements,
      d1_rows_read: counts.read,
      d1_rows_written: counts.written,
      failed_calls: counts.failed,
      missing_metadata: counts.missing,
      elapsed_ms: Date.now() - start,
      outcome: threw || counts.failed ? 'failed' : 'ok',
    });
  }
}
