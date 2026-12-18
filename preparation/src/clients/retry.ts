import {RETRY_DELAYS_MS} from '../config.ts';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** HTTP 429 or a 5xx status is retried; any other status is returned. */
export const retryable = (status: number) => status === 429 || status >= 500;

/**
 * Call at most four times: retry a retryable response or a network error after
 * `Retry-After` when given, otherwise after 2, 4 and 8 seconds (Preparation §2.3).
 * Every write is idempotent by construction, so a retry after a lost response is safe.
 */
export async function withRetry(
  call: () => Promise<Response>,
  delays: readonly number[] = RETRY_DELAYS_MS,
  stop: (response: Response) => Promise<boolean> = async () => false,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let response: Response | undefined;
    try {
      response = await call();
    } catch (error) {
      if (attempt >= delays.length) throw error;
    }
    if (
      response &&
      (!retryable(response.status) ||
        attempt >= delays.length ||
        (await stop(response)))
    )
      return response;
    const after = Number(response?.headers.get('retry-after'));
    await sleep(
      Number.isFinite(after) && after > 0 ? after * 1000 : delays[attempt],
    );
  }
}
