import {reportError} from '../../../../packages/shared/src/error-record.ts';
import {isIdentifier, isSafeCount, sha256Hex} from './bytes.ts';
import type {ReadSession, Row} from './session.ts';
import {ReadError} from './states.ts';

/** A registered byte range of an immutable object. The object key is internal: it is used
 *  for the R2 read and never returned to a host. */
export interface Locator {
  key: string;
  size: number;
  headerLength: number;
  headerDigest: string | null;
  offset: number;
  length: number;
  sha256: string;
}

const HEX = /^[0-9a-f]{64}$/;
/** Neighbouring ranges closer than this share one read. */
const GAP = 2048;
const CACHE_SECONDS = 3600;
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});

/** Same portable object-key rules as the D1 schema; checked again before any R2 read. */
function portableKey(key: unknown): key is string {
  return (
    isIdentifier(key, 1024) &&
    !key.startsWith('/') &&
    !key.includes('://') &&
    !key.includes('\\') &&
    !`/${key}/`.includes('/../') &&
    !key.includes('?') &&
    !key.includes('#')
  );
}

function inside(offset: number, length: number, size: number) {
  return (
    isSafeCount(offset) &&
    isSafeCount(length) &&
    length > 0 &&
    offset + length <= size
  );
}

/** The range a row registers, or null when it registers no object. */
export function locator(row: Row): Locator | null {
  if (row.object_id === null || row.object_id === undefined) return null;
  const size = Number(row.byte_count);
  const offset = Number(row.byte_start);
  const length = Number(row.byte_length);
  const headerLength = Number(row.header_length ?? 0);
  if (
    !portableKey(row.object_key) ||
    !inside(offset, length, size) ||
    typeof row.sha256 !== 'string' ||
    !HEX.test(row.sha256) ||
    (headerLength > 0 && !HEX.test(String(row.header_digest)))
  )
    throw new ReadError('corrupt', 'Inconsistent object registration');
  return {
    key: row.object_key,
    size,
    headerLength,
    headerDigest: headerLength ? String(row.header_digest) : null,
    offset,
    length,
    sha256: row.sha256,
  };
}

/** The ranges to read ahead; a damaged registration is reported by the read that needs it. */
export function registered(rows: Row[]): Locator[] {
  return rows.flatMap(row => {
    try {
      return locator(row) ?? [];
    } catch (error) {
      if (error instanceof ReadError) return [];
      throw error;
    }
  });
}

export function headerOf(of: Locator): Locator | null {
  return of.headerDigest
    ? {...of, offset: 0, length: of.headerLength, sha256: of.headerDigest}
    : null;
}

/** Whether one registered range lies within another of the same object. */
export const covers = (outer: Locator, inner: Locator) =>
  outer.key === inner.key &&
  outer.offset <= inner.offset &&
  outer.offset + outer.length >= inner.offset + inner.length;

function held(session: ReadSession, of: Locator): Uint8Array | null {
  const block = session.blocks
    .get(of.key)
    ?.find(
      b =>
        b.offset <= of.offset &&
        b.offset + b.bytes.length >= of.offset + of.length,
    );
  return block
    ? block.bytes.subarray(
        of.offset - block.offset,
        of.offset - block.offset + of.length,
      )
    : null;
}

async function readOnce(
  session: ReadSession,
  key: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  session.budget.spendRead(length);
  let bytes: ArrayBuffer | undefined;
  try {
    bytes = await (
      await session.objects.get(key, {range: {offset, length}})
    )?.arrayBuffer();
  } catch (error) {
    reportError(error, {
      tool: 'study',
      stage: 'object_read',
      code: 'temporary_failure',
    });
    throw new ReadError('temporary_failure', 'Object read failed');
  }
  if (bytes?.byteLength !== length)
    throw new ReadError(
      'corrupt',
      'A registered object is absent or truncated',
    );
  return new Uint8Array(bytes);
}

/** Fetches one block, in page-sized reads when it is larger than a page. */
async function fetchBlock(
  session: ReadSession,
  key: string,
  offset: number,
  length: number,
) {
  const {pageBytes, r2Bytes, r2Reads} = session.budget.limits;
  const reads = Math.ceil(length / pageBytes);
  if (length > r2Bytes || reads > r2Reads)
    throw new ReadError(
      'exceeds_limits',
      'A stored range exceeds the request allowance',
    );
  const usage = session.budget.usage();
  if (usage.r2Bytes + length > r2Bytes || usage.r2Reads + reads > r2Reads)
    throw new ReadError('budget', 'R2 read allowance used');
  const bytes = new Uint8Array(length);
  for (let at = 0; at < length; at += pageBytes) {
    const part = Math.min(pageBytes, length - at);
    bytes.set(await readOnce(session, key, offset + at, part), at);
  }
  const blocks = session.blocks.get(key) ?? [];
  blocks.push({offset, bytes});
  session.blocks.set(key, blocks);
}

/** The blocks that cover the ranges not yet held, in the order they are first wanted:
 *  neighbours and enclosed ranges share one, an enclosing range whatever its size. */
function coalesced(session: ReadSession, wanted: Locator[]) {
  const sorted = wanted
    .map((of, need) => ({...of, need}))
    .filter(of => !held(session, of))
    .sort((a, b) =>
      a.key === b.key
        ? a.offset - b.offset || b.length - a.length
        : a.key < b.key
          ? -1
          : 1,
    );
  const blocks: {key: string; offset: number; end: number; need: number}[] = [];
  for (const of of sorted) {
    const last = blocks.at(-1);
    const end = of.offset + of.length;
    if (
      last?.key === of.key &&
      (end <= last.end ||
        (of.offset <= last.end + GAP &&
          end - last.offset <= session.budget.limits.pageBytes))
    ) {
      last.end = Math.max(end, last.end);
      last.need = Math.min(of.need, last.need);
    } else blocks.push({key: of.key, offset: of.offset, end, need: of.need});
  }
  return blocks.sort((a, b) => a.need - b.need);
}

/** Reads ahead the ranges (and headers) of a batch as far as the allowance reaches; a range
 *  left unread here, for any reason, is reported by the read that needs it. */
export async function prefetch(session: ReadSession, wanted: Locator[]) {
  const all = wanted.flatMap(of => [of, headerOf(of) ?? of]);
  for (const block of coalesced(session, all)) {
    try {
      await fetchBlock(
        session,
        block.key,
        block.offset,
        block.end - block.offset,
      );
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      if (error.state !== 'exceeds_limits') return;
    }
  }
}

async function verified(
  of: Locator,
  bytes: Uint8Array,
): Promise<string | null> {
  if ((await sha256Hex(bytes)) !== of.sha256) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/** The verified text of one registered range, read on this request. Bytes that fail their
 *  digest are withheld. A smaller range inside an already fetched one is not read again. */
export async function readText(
  session: ReadSession,
  of: Locator,
): Promise<string> {
  if (!held(session, of))
    await fetchBlock(session, of.key, of.offset, of.length);
  const text = await verified(of, held(session, of)!);
  if (text === null)
    throw new ReadError('corrupt', 'Stored bytes failed their digest check');
  return text;
}

async function cached(session: ReadSession, key: string) {
  try {
    return await session.words!.get(key, 'arrayBuffer');
  } catch (error) {
    reportError(error, {tool: 'study', stage: 'word_cache', code: 'miss'});
    return null;
  }
}

/** Aid wording through the optional short-lived cache. The current index row names the
 *  identity, length and digest, so every hit is checked and a failing cache is a miss. */
export async function readAidText(
  session: ReadSession,
  of: Locator,
): Promise<string> {
  if (!session.words) return readText(session, of);
  const key = `aid/${of.sha256}/${of.length}`;
  const hit = await cached(session, key);
  if (hit?.byteLength === of.length) {
    const text = await verified(of, new Uint8Array(hit));
    if (text !== null) return text;
  }
  const text = await readText(session, of);
  try {
    await session.words.put(key, held(session, of)!.slice().buffer, {
      expirationTtl: CACHE_SECONDS,
    });
  } catch (error) {
    reportError(error, {tool: 'study', stage: 'word_cache', code: 'write'});
  }
  return text;
}
