import {sourceId} from './keys.ts';

export type SourceKind = 'text' | 'aid' | 'support' | 'relation';

/** An acquired input (§2.9); `url` is absent for supplied material. */
export interface InputEntry {
  key: string;
  url?: string;
  origin: string;
  version?: string;
  retrieved: string;
  sha256: string;
  bytes: number;
}

export interface Accepted {
  date: string;
  by: string;
  spec: string;
  basis: InputEntry[];
  /** SHA-256 of the `prepared/` objects for a valuable source, otherwise null. */
  prepared: string | null;
}

interface Common {
  format: 1;
  id: string;
  no: number;
  rights: Record<string, unknown>;
  cite: Record<string, unknown>;
  schemes: string[];
  division?: string | null;
  acceptance?: {result: 'passed' | 'failed'; date: string; by: string} | null;
  indexed?: string | null;
  removed?: {date: string; [field: string]: unknown} | null;
  spec: string;
  inputs: InputEntry[];
  basis: InputEntry[];
  [field: string]: unknown;
}

/** A text source names its scheme in `identity`; other kinds name `refscheme`. */
type ByKind =
  | {kind: 'text'; identity: {scheme: string} & Record<string, unknown>}
  | {
      kind: 'aid' | 'support' | 'relation';
      identity: Record<string, unknown>;
      refscheme: string;
    };

/** A valuable source carries its reason and, once accepted, the prepared digest. */
type ByValue =
  | {
      valuable: true;
      valuable_reason: string;
      accepted?: (Accepted & {prepared: string}) | null;
    }
  | {
      valuable: false;
      valuable_reason: string | null;
      accepted?: (Accepted & {prepared: null}) | null;
    };

/** The fields the contract checks; others are carried as written. */
export type SourceManifest = Common & ByKind & ByValue;

/** The concrete source specification used to produce the held evidence. */
export const preparationSpec = (id: string, commit: string) =>
  `preparation/sources/${sourceId(id)}/spec.md@${commit}`;

/** The previous directory-level recipe references predate the clean rebuild. */
export function hasCurrentPreparation(
  manifest: Pick<SourceManifest, 'id' | 'spec'>,
) {
  const prefix = preparationSpec(manifest.id, '');
  return (
    manifest.spec.startsWith(prefix) &&
    /^[a-f0-9]{40}$/.test(manifest.spec.slice(prefix.length))
  );
}

export const hasCurrentAcceptance = (manifest: SourceManifest) =>
  manifest.acceptance?.result === 'passed' && hasCurrentPreparation(manifest);

const SHA256 = /^[0-9a-f]{64}$/;
const KINDS = ['text', 'aid', 'support', 'relation'];

function checkInput(entry: InputEntry): void {
  if (
    !SHA256.test(entry.sha256) ||
    !Number.isSafeInteger(entry.bytes) ||
    entry.bytes < 0 ||
    Number.isNaN(Date.parse(entry.retrieved)) ||
    !entry.key ||
    !entry.origin
  )
    throw new Error(`Invalid input entry: ${entry.key}`);
}

const nonblank = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '';

function checkIdentity(manifest: SourceManifest): void {
  sourceId(manifest.id);
  const validNo =
    Number.isInteger(manifest.no) && manifest.no >= 1 && manifest.no <= 65535;
  if (
    manifest.format !== 1 ||
    !validNo ||
    !KINDS.includes(manifest.kind) ||
    !nonblank(
      manifest.kind === 'text' ? manifest.identity?.scheme : manifest.refscheme,
    ) ||
    typeof manifest.valuable !== 'boolean' ||
    (manifest.valuable && !nonblank(manifest.valuable_reason))
  )
    throw new Error(`Invalid manifest: ${manifest.id}`);
}

/**
 * A targeted check of a manifest typed as `SourceManifest`, not a parser of
 * arbitrary JSON. Refuse a manifest whose identity, numbering, inputs or acceptance break §2.1
 * or §2.9: a text source needs `identity.scheme`, any other kind `refscheme`,
 * and an accepted valuable source its `prepared` digest (null otherwise).
 */
export function validateManifest(manifest: SourceManifest): void {
  checkIdentity(manifest);
  const {accepted} = manifest;
  for (const entry of [
    ...manifest.inputs,
    ...manifest.basis,
    ...(accepted?.basis ?? []),
  ])
    checkInput(entry);
  if (
    accepted &&
    (manifest.valuable
      ? typeof accepted.prepared !== 'string' || !SHA256.test(accepted.prepared)
      : accepted.prepared !== null)
  )
    throw new Error(`Invalid accepted digest: ${manifest.id}`);
}

/** A source's number is one more than the highest in any manifest; never reused. */
export function nextSourceNo(manifests: readonly {no: number}[]): number {
  return Math.max(0, ...manifests.map(manifest => manifest.no)) + 1;
}

/** SHA-256 hex of the lines `<evidence key> <MD5 hex>\n` of prepared objects in key order. */
export async function preparedDigest(
  objects: readonly {key: string; md5: string}[],
): Promise<string> {
  const text = [...objects]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({key, md5}) => `${key} ${md5}\n`)
    .join('');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), b =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

/**
 * Whether a backed-up valuable source is coherent (§2.3). `present` maps input
 * keys to their SHA-256; `prepared` lists the copied `prepared/` objects.
 */
export async function isCoherent(
  manifest: SourceManifest,
  present: ReadonlyMap<string, string>,
  prepared: readonly {key: string; md5: string}[],
): Promise<boolean> {
  const needed = [
    ...manifest.inputs,
    ...manifest.basis,
    ...(manifest.accepted?.basis ?? []),
  ];
  if (needed.some(input => present.get(input.key) !== input.sha256))
    return false;
  return manifest.accepted
    ? (await preparedDigest(prepared)) === manifest.accepted.prepared
    : prepared.length === 0;
}
