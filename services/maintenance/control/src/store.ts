/** The two private buckets Control uses (Platform Cloudflare To-Be): serving objects and retained
 *  inputs. Tests supply an in-memory stand-in. */
export interface ObjectStore {
  list(
    prefix: string,
    cursor?: string,
  ): Promise<{objects: Array<{key: string; size: number}>; cursor?: string}>;
  /** The text of an object stored with exactly this size, otherwise null. */
  read(key: string, expectedBytes: number): Promise<string | null>;
  /** The stored size, or null when nothing is stored under the key. */
  head(key: string): Promise<number | null>;
  remove?(keys: string[]): Promise<void>;
}

/** Immutable private records outside D1 (intents, receipts, withdrawals, correction inputs). */
export interface RecordStore extends ObjectStore {
  /** Store only if the key is free. False means a record already exists there. */
  create(key: string, text: string): Promise<boolean>;
}
