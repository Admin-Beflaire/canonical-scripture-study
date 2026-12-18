import type {ErrorCode} from '@css/control/registry';

export interface Item {
  at?: string;
  detail: string;
}

/**
 * A located failure of a step (Source Preparation §2.2, §3.4). Its message and items can quote
 * task and record data, so they go only to the private task result, never to the public log.
 */
export class OpError extends Error {
  readonly code: ErrorCode;
  readonly items: readonly Item[];
  constructor(code: ErrorCode, message: string, items: readonly Item[] = []) {
    super(message);
    this.name = 'OpError';
    this.code = code;
    this.items = items;
  }
}

/** Run `work`, turning any other exception into `code` with its message as context. */
export async function as<T>(
  code: ErrorCode,
  work: () => T | Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof OpError) throw error;
    throw new OpError(code, error instanceof Error ? error.message : 'failed');
  }
}
