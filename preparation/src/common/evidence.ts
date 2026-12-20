/** Inputs, prepared evidence and its stored read-back, shared by prepare, check and extract. */
import {readRecords, serializeObject} from '@css/contracts/src/data/index.ts';
import type {
  SourceManifest,
  InputEntry,
} from '@css/contracts/src/data/index.ts';
import type {Context, Element, Mapped, Rec, SourceModule} from '../context.ts';
import {OpError, as} from '../errors.ts';
import {evidencePrefix, inputName, sha256, text} from './keys.ts';
import {readPrefix} from './objects.ts';
import {applyRecords, readRecordFile} from './records.ts';

/** The source module of a step's target; a missing module fails as `input`. */
export function requireModule(ctx: Context, id: string): SourceModule {
  const module = ctx.modules.get(id);
  if (!module) throw new OpError('input', `No source module for ${id}`);
  return module;
}

/**
 * Read and verify the inputs of an entry list by SHA-256 (and the approved
 * pins); a mismatch fails as `upstream`. Returns the bytes by input name.
 */
export async function verifiedInputs(
  ctx: Context,
  manifest: SourceManifest,
  entries: readonly InputEntry[],
): Promise<Map<string, Uint8Array>> {
  const pins = approvedPins(manifest);
  requireApprovedSet(
    manifest,
    entries.map(entry => inputName(entry.key)),
  );
  const result = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const name = inputName(entry.key);
    if (result.has(name)) throw new OpError('input', `Duplicate input ${name}`);
    const bytes = await ctx.maintenance.get(entry.key);
    if (!bytes || sha256(bytes) !== entry.sha256)
      throw new OpError(
        'upstream',
        `Input ${name} does not match its recorded SHA-256`,
        [{at: name, detail: bytes ? 'digest differs' : 'object missing'}],
      );
    const pin = pins.get(name);
    if (pin && pin !== entry.sha256)
      throw new OpError(
        'upstream',
        `Input ${name} differs from its approved pin`,
      );
    result.set(name, bytes);
  }
  if (!entries.length)
    throw new OpError(
      'input',
      `${manifest.id} has no inputs to verify; acquire and prepare it first`,
    );
  return result;
}

/**
 * For an approved version, the inputs must be exactly the approved files: each pinned name once,
 * none omitted and no other. Their digests are compared where the bytes are read.
 */
export function requireApprovedSet(
  manifest: SourceManifest,
  names: readonly string[],
): void {
  if (!manifest.approved) return;
  const pinned = [...approvedPins(manifest).keys()].sort();
  const given = [...names].sort();
  if (
    new Set(names).size !== names.length ||
    given.join('\n') !== pinned.join('\n')
  )
    throw new OpError(
      'input',
      `${manifest.id} inputs are not exactly the files of its approved version`,
    );
}

export function approvedPins(manifest: SourceManifest): Map<string, string> {
  const approved = manifest.approved as
    {pins?: {name: string; sha256: string}[]} | null | undefined;
  return new Map((approved?.pins ?? []).map(pin => [pin.name, pin.sha256]));
}

/** Read the supplied elements with the module's adapter; a reader failure is `spec`. */
export const readElements = (
  module: SourceModule,
  inputs: ReadonlyMap<string, Uint8Array>,
) => as('spec', () => module.adapter.read(inputs));

/** Read the verified source and collect the witness identities attributable to its extent. */
export async function evidenceBasis(
  module: SourceModule,
  inputs: ReadonlyMap<string, Uint8Array>,
) {
  const names = new Set<string>();
  const elements = await as('spec', () => module.adapter.read(inputs, names));
  const descriptions = module.source.cite.w ?? {};
  const witnesses = Object.fromEntries(
    [...names]
      .sort()
      .map(name => [
        name,
        Object.hasOwn(descriptions, name)
          ? descriptions[name]
          : `Unresolved witness (${name})`,
      ]),
  );
  return {elements, witnesses};
}

export function withWitnesses(
  manifest: SourceManifest,
  witnesses: Record<string, string>,
) {
  const cite = {...manifest.cite};
  delete cite.w;
  return Object.keys(witnesses).length ? {...cite, w: witnesses} : cite;
}

/** Map, attach the preserved records and serialize: the expected evidence objects. */
export async function expectedEvidence(
  ctx: Context,
  manifest: SourceManifest,
  module: SourceModule,
  elements: readonly Element[],
): Promise<Map<string, Uint8Array>> {
  const prefix = evidencePrefix(manifest.kind, manifest.id);
  const mapped = await as('spec', () => module.adapter.map(elements));
  const objects = applyRecords(
    manifest.kind,
    mapped,
    await readRecordFile(ctx, manifest.id, 'corrections'),
    await readRecordFile(ctx, manifest.id, 'enrichments'),
  );
  return as('spec', () => serialized(prefix, objects));
}

function serialized(prefix: string, objects: readonly Mapped[]) {
  const result = new Map<string, Uint8Array>();
  for (const {key, records} of objects) {
    if (!key.startsWith(prefix) || result.has(key))
      throw new Error(`Invalid or duplicate evidence key ${key}`);
    result.set(key, serializeObject(records));
  }
  return result;
}

/** Every stored evidence object of the source, as bytes. */
export const storedEvidence = (ctx: Context, manifest: SourceManifest) =>
  readPrefix(ctx.evidence, evidencePrefix(manifest.kind, manifest.id));

/** Stored records per evidence key, for the source check. */
export function storedRecords(
  objects: ReadonlyMap<string, Uint8Array>,
): Map<string, Rec[]> {
  return new Map(
    [...objects].map(([key, bytes]) => [
      key,
      readRecords(bytes).map(({offset, length, record}) => {
        // The writer emits compact JSON. This also catches duplicate field names that JSON.parse collapses.
        if (
          JSON.stringify(record) !==
          text(bytes.subarray(offset, offset + length - 1))
        )
          throw new OpError(
            'check',
            'Stored record has noncanonical JSON or duplicate fields',
            [{at: `${key}@${offset}`, detail: 'stored record encoding'}],
          );
        return record;
      }),
    ]),
  );
}

const QUALIFIED = /^([a-z][a-z0-9-]{1,39}):/;

/** Schemes the stored records depend on (Source Records §2.9). */
export function deriveSchemes(
  manifest: SourceManifest,
  records: ReadonlyMap<string, Rec[]>,
): string[] {
  if (manifest.kind === 'text') return [manifest.identity.scheme];
  const schemes = new Set([manifest.refscheme]);
  const visit = (ref: unknown) => {
    const n = (ref as {n?: unknown})?.n;
    for (const label of Array.isArray(n) ? n : [n]) {
      const match = typeof label === 'string' ? QUALIFIED.exec(label) : null;
      if (match) schemes.add(match[1]);
    }
  };
  for (const list of records.values())
    for (const record of list)
      for (const field of ['p', 'refs', 'a', 'b'])
        for (const ref of [record[field]].flat()) if (ref) visit(ref);
  return [...schemes].sort();
}
