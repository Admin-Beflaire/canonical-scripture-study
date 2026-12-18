import type {ErrorCode} from '@css/control/registry';

export interface Item {
  at?: string;
  detail: string;
}

/** A located, safe failure of a step (Source Preparation §2.2, §3.4). */
export class OpError extends Error {
  readonly code: ErrorCode;
  readonly items: readonly Item[];
  /** False when the message comes from another error and may quote private content. */
  readonly authored: boolean;
  constructor(
    code: ErrorCode,
    message: string,
    items: readonly Item[] = [],
    authored = true,
  ) {
    super(message);
    this.name = 'OpError';
    this.code = code;
    this.items = items;
    this.authored = authored;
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
    throw new OpError(
      code,
      error instanceof Error ? error.message : 'failed',
      [],
      false,
    );
  }
}
