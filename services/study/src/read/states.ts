import {OwnMessageError} from '../../../../packages/shared/src/error-record.ts';

/** Distinct read outcomes. A no-match is never reported as missing data, and a
 *  temporary failure or corruption is never reported as an empty result. */
export type ReadState =
  | 'no_match' // searched the stated extent and found nothing
  | 'missing_index' // no active index for this source/capability
  | 'incompatible_index' // an active index uses a format this Study does not read; rebuild needed
  | 'missing_evidence' // a reference is not available in the active data
  | 'unresolved_mapping' // an endpoint or correspondence exists but cannot be resolved here
  | 'unsupported_capability' // e.g. phrase, proximity or fuzzy lookup
  | 'corrupt' // stored bytes or records fail their checks; withheld
  | 'temporary_failure' // a provider read failed; retry may succeed
  | 'budget' // the request allowance is used; continue in another request
  | 'exceeds_limits' // one stored item is larger than any request may read; withheld
  | 'invalid_request' // malformed input or continuation
  | 'skill_required'; // the call lacks the code of the skill for its mode

export class ReadError extends OwnMessageError {
  readonly state: ReadState;
  constructor(state: ReadState, message: string) {
    super(message);
    this.name = 'ReadError';
    this.state = state;
  }
}

export interface Limitation {
  state: ReadState;
  scope: string;
  detail: string;
}

export function limitation(
  state: ReadState,
  scope: string,
  detail: string,
): Limitation {
  return {state, scope, detail};
}

const WITHHELD: ReadState[] = [
  'corrupt',
  'exceeds_limits',
  'incompatible_index',
];

/** Whether a read stopped for a reason a later call can overcome: the batch ends there and
 *  continues from the first unread position. */
export function interrupted(error: unknown): error is ReadError {
  return (
    error instanceof ReadError &&
    (error.state === 'budget' || error.state === 'temporary_failure')
  );
}

/** Runs the read of one independent item. Material that cannot be served is withheld and
 *  stated, so the other evidence of the batch is still returned. */
export async function withholding<T>(
  limit: (note: Limitation) => void,
  subject: string,
  read: () => Promise<T>,
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof ReadError) || !WITHHELD.includes(error.state))
      throw error;
    limit(limitation(error.state, subject, error.message));
    return null;
  }
}
