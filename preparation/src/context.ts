import type {
  Form,
  IndexDatabase,
  MapLine,
  SourceKind,
  VerseList,
} from '@css/contracts/src/data/index.ts';
import type {LicenceRecord, LicenceRef} from './common/licences.ts';
import type {Item} from './errors.ts';
import type {PreservedFields} from './checks/compare.ts';

export type Rec = Record<string, unknown>;

/** One stored object as listed: its key and the MD5 hex of its bytes. */
export interface Listed {
  key: string;
  etag: string;
}

/** The R2 operations preparation uses (Source Preparation §2.3). */
export interface Bucket {
  get(key: string): Promise<Uint8Array | null>;
  /** Single-request put, so the ETag is the MD5 of the bytes. */
  put(key: string, body: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  /** Every key under the prefix with its ETag, in key order. */
  list(prefix: string): Promise<Listed[]>;
}

export interface Counters {
  r2: {
    get: number;
    put: number;
    list: number;
    delete: number;
    bytes_in: number;
    bytes_out: number;
  };
  d1: {calls: number; rows_read: number; rows_written: number};
  objects: {put: number; deleted: number; unchanged: number};
}

export const newCounters = (): Counters => ({
  r2: {get: 0, put: 0, list: 0, delete: 0, bytes_in: 0, bytes_out: 0},
  d1: {calls: 0, rows_read: 0, rows_written: 0},
  objects: {put: 0, deleted: 0, unchanged: 0},
});

/** A downloaded upstream file, already hashed while it was read. */
export interface Download {
  bytes: Uint8Array;
  sha256: string;
  /** The final URL after admitted redirects. */
  origin: string;
}
export type Fetcher = (
  url: string,
  admitted: readonly string[],
) => Promise<Download>;

/** `source.json` of a source module (Source Preparation §2.4). */
export interface SourceJson {
  id: string;
  kind: SourceKind;
  identity: Record<string, unknown> & {origin?: string; scheme?: string};
  /** The provider licence records that apply, or name excluded material. */
  licences: LicenceRef[];
  /** Source-specific notices, such as the change note. */
  notices: string[];
  cite: {c: string; by?: Record<string, string>; w?: Record<string, string>};
  division?: string;
  refscheme?: string;
  tok?: string;
  inputs: {name: string; url?: string; supplied?: boolean}[];
  approved_version?: boolean;
}

/** A supplied element with its input location; `object` names its evidence object. */
export interface Element {
  object: string;
  at: string;
  [field: string]: unknown;
}

export interface Mapped {
  /** Full evidence key, such as `text/<id>/Gen.1.ndjson`. */
  key: string;
  records: {form: Form; record: Rec}[];
}

export interface Adapter {
  read(
    inputs: ReadonlyMap<string, Uint8Array>,
    witnesses?: Set<string>,
  ): Element[];
  map(elements: readonly Element[]): Mapped[];
  /** Source-specific comparisons of the supplied elements with the stored records. */
  check(
    elements: readonly Element[],
    stored: ReadonlyMap<string, Rec[]>,
    options?: {
      witnesses?: Readonly<Record<string, string>>;
      preserved?: PreservedFields;
    },
  ): Item[];
  correspondences?(elements: readonly Element[]): MapLine[];
}

export interface SourceModule {
  source: SourceJson;
  adapter: Adapter;
}

export interface Context {
  instance: string;
  commit: string;
  task: string;
  /** The task's acquisition cutoff (ISO 8601 UTC). */
  cutoff: string;
  now(): Date;
  evidence: Bucket;
  maintenance: Bucket;
  text: IndexDatabase;
  saids: IndexDatabase;
  fetch: Fetcher;
  modules: ReadonlyMap<string, SourceModule>;
  /** Provider licence records by file stem. */
  licences: ReadonlyMap<string, LicenceRecord>;
  /** The committed units file of a division, null when there is none. */
  divisionFile(division: string): Uint8Array | null;
  list: VerseList;
  counters: Counters;
  /** UTF-8 bytes this step's output may add to the task result. */
  room: number;
}

export const today = (ctx: Pick<Context, 'now'>) =>
  ctx.now().toISOString().slice(0, 10);
export const instant = (ctx: Context) =>
  ctx
    .now()
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
