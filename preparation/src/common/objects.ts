/** Prefix listing, ETag comparison and write or delete sets (Source Preparation §2.5). */
import type {Bucket, Context} from '../context.ts';
import {md5} from './keys.ts';

export interface WriteSet {
  put: [key: string, bytes: Uint8Array][];
  remove: string[];
  unchanged: number;
}

/** Compare the desired objects of a prefix with its listed ETags. */
export async function writeSet(
  bucket: Bucket,
  prefix: string,
  desired: ReadonlyMap<string, Uint8Array>,
): Promise<WriteSet> {
  const current = new Map(
    (await bucket.list(prefix)).map(({key, etag}) => [key, etag]),
  );
  const put: WriteSet['put'] = [];
  let unchanged = 0;
  for (const [key, bytes] of desired) {
    if (!key.startsWith(prefix)) throw new Error(`Key outside ${prefix}`);
    if (current.get(key) === md5(bytes)) unchanged++;
    else put.push([key, bytes]);
  }
  const remove = [...current.keys()].filter(key => !desired.has(key));
  return {put, remove, unchanged};
}

export const isEmpty = (set: WriteSet) => !set.put.length && !set.remove.length;

/** Put, then delete, counting the objects of the step result. */
export async function applyWriteSet(
  ctx: Context,
  bucket: Bucket,
  set: WriteSet,
): Promise<void> {
  ctx.counters.objects.unchanged += set.unchanged;
  for (const [key, bytes] of set.put) {
    await bucket.put(key, bytes);
    ctx.counters.objects.put++;
  }
  for (const key of set.remove) {
    await bucket.delete(key);
    ctx.counters.objects.deleted++;
  }
}

const equal = (a: Uint8Array | null, b: Uint8Array) =>
  a !== null && a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Write one object only when its bytes differ; true when written. */
export async function putIfChanged(
  ctx: Pick<Context, 'counters'>,
  bucket: Bucket,
  key: string,
  bytes: Uint8Array,
): Promise<boolean> {
  if (equal(await bucket.get(key), bytes)) {
    ctx.counters.objects.unchanged++;
    return false;
  }
  await bucket.put(key, bytes);
  ctx.counters.objects.put++;
  return true;
}

/** Delete every key under a prefix; a repeated call finds nothing. */
export async function deletePrefix(
  ctx: Pick<Context, 'counters'>,
  bucket: Bucket,
  prefix: string,
): Promise<void> {
  for (const {key} of await bucket.list(prefix)) {
    await bucket.delete(key);
    ctx.counters.objects.deleted++;
  }
}

/** Read every object of a prefix, in key order. */
export async function readPrefix(
  bucket: Bucket,
  prefix: string,
): Promise<Map<string, Uint8Array>> {
  const result = new Map<string, Uint8Array>();
  for (const {key} of await bucket.list(prefix)) {
    const bytes = await bucket.get(key);
    if (bytes) result.set(key, bytes);
  }
  return result;
}

/** Wrap a bucket so its calls and bytes count in the step result. */
export function counted(
  bucket: Bucket,
  ctx: () => Context['counters'],
): Bucket {
  return {
    async get(key) {
      ctx().r2.get++;
      const bytes = await bucket.get(key);
      ctx().r2.bytes_in += bytes?.length ?? 0;
      return bytes;
    },
    async put(key, body) {
      ctx().r2.put++;
      ctx().r2.bytes_out += body.length;
      await bucket.put(key, body);
    },
    async delete(key) {
      ctx().r2.delete++;
      await bucket.delete(key);
    },
    async list(prefix) {
      const items = await bucket.list(prefix);
      ctx().r2.list += Math.max(1, Math.ceil(items.length / 1000));
      return items;
    },
  };
}
