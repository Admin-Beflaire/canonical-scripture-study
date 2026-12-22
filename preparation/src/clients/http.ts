/** Upstream HTTPS downloads limited to admitted origins (Preparation §2.3). */
import {createHash} from 'node:crypto';
import {MAX_REDIRECTS, RETRY_DELAYS_MS} from '../config.ts';
import type {Fetcher} from '../context.ts';
import {OpError} from '../errors.ts';
import {withRetry} from './retry.ts';

const admittedUrl = (url: URL, admitted: readonly string[]) =>
  url.protocol === 'https:' && admitted.includes(url.origin);

/** A GitHub token sent only to URLs under `prefix`. */
export interface Credential {
  prefix: string;
  token: string;
}

/** The token and raw-content headers for a URL under the prefix; none for any other. */
function headers(url: URL, credential?: Credential): Record<string, string> {
  if (!credential || !url.href.startsWith(credential.prefix)) return {};
  if (!credential.token)
    throw new OpError(
      'upstream',
      'The read token for this input is not configured',
    );
  return {
    authorization: `Bearer ${credential.token}`,
    accept: 'application/vnd.github.raw+json',
  };
}

/**
 * Fetch an `https` URL on an admitted origin, following at most five
 * redirects, each resolved against the response URL that carried it and
 * followed only to an admitted origin; any other redirect fails before its
 * body is read. The body is hashed while it is read. The credential is decided
 * for each URL, so a redirect does not carry it elsewhere.
 */
export function upstream(
  fetcher: typeof fetch = fetch,
  delays: readonly number[] = RETRY_DELAYS_MS,
  credential?: Credential,
): Fetcher {
  return async (start, admitted) => {
    let url = new URL(start);
    for (let hop = 0; ; hop++) {
      if (!admittedUrl(url, admitted))
        throw new OpError(
          'upstream',
          `${url.origin} is not an admitted origin`,
        );
      const current = url;
      const sent = headers(current, credential);
      let response: Response;
      try {
        response = await withRetry(
          () => fetcher(current, {redirect: 'manual', headers: sent}),
          delays,
        );
      } catch {
        throw new OpError(
          'upstream',
          `${current.origin}: network error after retries`,
        );
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location || hop >= MAX_REDIRECTS)
          throw new OpError(
            'upstream',
            `${current.origin}: redirect without location or too many redirects`,
          );
        url = new URL(location, current);
        continue;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new OpError(
          'upstream',
          `${current.origin}: HTTP ${response.status}`,
        );
      }
      const hash = createHash('sha256');
      const chunks: Uint8Array[] = [];
      for await (const chunk of response.body) {
        hash.update(chunk);
        chunks.push(chunk);
      }
      return {
        bytes: Buffer.concat(chunks),
        sha256: hash.digest('hex'),
        origin: current.href,
      };
    }
  };
}
