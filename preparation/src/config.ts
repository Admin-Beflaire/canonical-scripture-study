/**
 * Run bounds (Source Preparation §2.8), changed only by a reviewed change after
 * a fit measurement. The compare page and apply chunk of indexing are the
 * contract constants of `packages/contracts/src/data/indexing.ts`.
 */

/** Retries of a provider call after HTTP 429, a 5xx status or a network error. */
export const RETRY_DELAYS_MS = [2000, 4000, 8000];
/** Redirects followed by an upstream download. */
export const MAX_REDIRECTS = 5;
/** The private repository read with `ARTICLE_READ_TOKEN`: the published God's Character article. */
export const ARTICLE_REPOSITORY =
  'https://api.github.com/repos/Admin-Beflaire/what-the-bible-says-about/contents/';
/** Bytes of records or elements one `extract` step returns before `next`. */
export const EXTRACT_BYTES = 256 * 1024;
/** Result bytes kept free for a step's own fields, counts and a failure. */
export const STEP_RESERVE_BYTES = 16 * 1024;
/** Located error items kept in a result; `total` gives the full count. */
export const MAX_ITEMS = 200;
