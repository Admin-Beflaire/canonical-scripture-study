/** What one Study call needs: bindings, bounds, per-call counters and its failure form. */
import {BOUNDS, type Bounds} from './config.ts';
import type {Section} from './refs.ts';

export interface Deps {
  text: D1Database;
  saids: D1Database;
  evidence: Pick<R2Bucket, 'get'>;
  bounds?: Partial<Bounds>;
  log?: (line: Record<string, unknown>) => void;
}

export type Code =
  'invalid_input' | 'changed' | 'limit' | 'provider' | 'internal';

/**
 * A tool failure: `message` goes to the host; `reason`, `stage` and `status`
 * are safe diagnostics for the log line, never arguments or evidence.
 */
export class StudyError extends Error {
  readonly code: Code;
  readonly stage?: string;
  readonly reason: string;
  readonly status?: number;

  constructor(
    code: Code,
    message: string,
    options: {stage?: string; reason?: string; status?: number} = {},
  ) {
    super(message);
    this.code = code;
    this.stage = options.stage;
    this.reason = options.reason ?? code.replace('_', ' ');
    this.status = options.status;
  }
}

export const invalid = (message: string) =>
  new StudyError('invalid_input', message);

export const changed = (reason: string) =>
  new StudyError(
    'changed',
    'the evidence changed while it was read; repeat the original request without cursor',
    {stage: 'read', reason},
  );

/** Per-call counters for the log line (Study MCP §2.3). */
export interface Stats {
  d1: number;
  rows: number;
  r2: number;
  bytes: number;
}

export interface Call {
  deps: Deps;
  bounds: Bounds;
  stats: Stats;
  /** The scheme-map sections read by this call, by object key. */
  sections: Map<string, Promise<Section | null>>;
  /** Sources whose credit and citation the host already has in its conversation. */
  known: ReadonlySet<string>;
}

export function newCall(deps: Deps): Call {
  return {
    deps,
    bounds: {...BOUNDS, ...deps.bounds},
    stats: {d1: 0, rows: 0, r2: 0, bytes: 0},
    sections: new Map(),
    known: new Set(),
  };
}
