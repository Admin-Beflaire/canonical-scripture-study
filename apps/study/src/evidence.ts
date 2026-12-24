/**
 * Range reads and record splitting (Study MCP §2.10): logical ranges are known
 * from the rows; nearby ranges of one object are fetched together within the
 * read budget, and only complete records inside a logical range are returned.
 */
import {changed, type Call} from './context.ts';
import {retried} from './db.ts';
import {readSection, type Section} from './refs.ts';

export interface Range {
  key: string;
  offset: number;
  length: number;
}

export interface Line {
  /** The record line without its `\n`, as stored. */
  text: string;
  record: Record<string, unknown>;
  /** Offset just after the record's `\n`. */
  end: number;
}

interface Chunk {
  offset: number;
  bytes: Uint8Array;
  /** The object ended before the requested length. */
  short: boolean;
}

const decoder = new TextDecoder('utf-8', {fatal: true});
const end = (r: Range) => r.offset + r.length;

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const result = new Uint8Array(a.length + b.length);
  result.set(a);
  result.set(b, a.length);
  return result;
}

export class Reader {
  private chunks = new Map<string, Chunk[]>();
  private call: Call;
  constructor(call: Call) {
    this.call = call;
  }

  private get spent() {
    return this.call.stats.bytes;
  }

  /** Whether the read bounds allow another fetch. */
  get open() {
    const {MAX_READ_BYTES, MAX_R2_READS} = this.call.bounds;
    return this.spent < MAX_READ_BYTES && this.call.stats.r2 < MAX_R2_READS;
  }

  /**
   * One R2 read with its body: the whole body, or with `toNewline` the body up
   * to and including the first `\n`. A failure of the request or of the body
   * is retried once as a whole; bytes of a failed attempt are counted and
   * dropped. Null when the object does not exist.
   */
  private async read(
    key: string,
    range?: {offset: number; length: number},
    toNewline = false,
  ): Promise<Uint8Array | null> {
    return retried('r2 read', async () => {
      this.call.stats.r2++;
      const object = await this.call.deps.evidence.get(
        key,
        range ? {range} : undefined,
      );
      if (!object) return null;
      const reader = object.body.getReader();
      let bytes: Uint8Array = new Uint8Array(0);
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        this.call.stats.bytes += value.length;
        bytes = concat(bytes, value);
        if (toNewline && value.includes(0x0a)) {
          await reader.cancel();
          break;
        }
      }
      return bytes;
    });
  }

  /** A book's section of a scheme map, read whole once per call; null when there is no copy. */
  section(scheme: string, book: string): Promise<Section | null> {
    const {sections} = this.call;
    const key = `schemes/${scheme}/${book}.ndjson`;
    if (!sections.has(key))
      sections.set(
        key,
        this.read(key).then(bytes => bytes && readSection(scheme, book, bytes)),
      );
    return sections.get(key)!;
  }

  private covering(key: string, at: number): Chunk | undefined {
    return this.chunks
      .get(key)
      ?.find(c => c.offset <= at && at < c.offset + c.bytes.length);
  }

  /** Fetch from `at` through this range and nearby later ones, within the budget. */
  private async fetchRange(
    range: Range,
    at: number,
    upcoming: readonly Range[],
    first: boolean,
  ): Promise<Chunk | null> {
    const {MAX_READ_BYTES, RANGE_GAP} = this.call.bounds;
    if (!this.open && !first) return null;
    let stop = end(range);
    for (const next of upcoming) {
      if (next.key !== range.key || next.offset < at) continue;
      if (next.offset > stop + RANGE_GAP) break;
      stop = Math.max(stop, end(next));
    }
    const room = Math.max(MAX_READ_BYTES - this.spent, 0);
    const length = Math.max(Math.min(stop - at, room), first ? 1 : 0);
    if (!length) return null;
    const bytes = await this.read(range.key, {offset: at, length});
    if (!bytes) throw changed('object missing');
    const chunk = {offset: at, bytes, short: bytes.length < length};
    if (!this.chunks.has(range.key)) this.chunks.set(range.key, []);
    this.chunks.get(range.key)!.push(chunk);
    return chunk;
  }

  /** Read on from the chunk's end to the record's `\n`, beyond the budget: the call's first record. */
  private async complete(range: Range, chunk: Chunk): Promise<void> {
    const from = chunk.offset + chunk.bytes.length;
    const length = end(range) - from;
    const more = await this.read(range.key, {offset: from, length}, true);
    if (!more) throw changed('object missing');
    if (!more.includes(0x0a)) chunk.short = more.length < length;
    chunk.bytes = concat(chunk.bytes, more);
  }

  /** The chunk holding `at`, fetched when needed; null when a read bound stops the call. */
  private async chunkAt(
    range: Range,
    at: number,
    start: number,
    upcoming: readonly Range[],
    first: boolean,
  ): Promise<Chunk | null> {
    const chunk = this.covering(range.key, start);
    if (chunk && chunk.offset + chunk.bytes.length > at) return chunk;
    return this.fetchRange(range, start, upcoming, first);
  }

  /** The offset in the chunk of the `\n` ending the record at `at`, or -1. */
  private newline(range: Range, chunk: Chunk, at: number): number {
    const limit =
      Math.min(chunk.offset + chunk.bytes.length, end(range)) - chunk.offset;
    return chunk.bytes.subarray(0, limit).indexOf(0x0a, at - chunk.offset);
  }

  /**
   * The record of `range` starting at `at`, or null when a read bound stops
   * the call before it. `resumed` checks that `at` follows a `\n`.
   */
  async record(
    range: Range,
    at: number,
    upcoming: readonly Range[],
    first: boolean,
    resumed = false,
  ): Promise<Line | null> {
    if (at < range.offset || at >= end(range)) throw changed('resume point');
    const start = resumed && at > range.offset ? at - 1 : at;
    const chunk = await this.chunkAt(range, at, start, upcoming, first);
    if (!chunk) return null;
    if (start < at && chunk.bytes[start - chunk.offset] !== 0x0a)
      throw changed('resume point');
    let newline = this.newline(range, chunk, at);
    if (newline < 0) {
      if (chunk.offset + chunk.bytes.length >= end(range) || chunk.short)
        throw changed('range end');
      // Bytes after the last `\n` of a cut fetch are read again by the next call.
      if (!first) return null;
      await this.complete(range, chunk);
      newline = this.newline(range, chunk, at);
      if (newline < 0) throw changed('range end');
    }
    return parse(
      chunk.bytes.subarray(at - chunk.offset, newline),
      chunk.offset + newline + 1,
    );
  }
}

/** One complete record line; anything else means the bytes changed. */
function parse(bytes: Uint8Array, after: number): Line {
  let text: string;
  let record: unknown;
  try {
    text = decoder.decode(bytes);
    record = JSON.parse(text);
  } catch {
    throw changed('record');
  }
  if (!record || typeof record !== 'object' || Array.isArray(record))
    throw changed('record');
  return {text, record: record as Record<string, unknown>, end: after};
}
