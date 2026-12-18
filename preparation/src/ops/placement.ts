/** Placement of a source's material when its valuable classification changes (`register`). */
import {preparedDigest} from '@css/contracts/src/data/index.ts';
import type {
  InputEntry,
  SourceManifest,
} from '@css/contracts/src/data/index.ts';
import type {Context} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  evidencePrefix,
  inputsPrefix,
  md5,
  preparedPrefix,
} from '../common/keys.ts';
import {writeManifest} from '../common/manifest.ts';
import {
  applyWriteSet,
  deletePrefix,
  readPrefix,
  writeSet,
} from '../common/objects.ts';

const file = (key: string) => key.slice(key.lastIndexOf('/') + 1);

/** Make `prepared/` equal to the evidence and return its digest (`keepAccepted`). */
export async function keepAccepted(
  ctx: Context,
  manifest: SourceManifest,
): Promise<string> {
  const evidence = await readPrefix(
    ctx.evidence,
    evidencePrefix(manifest.kind, manifest.id),
  );
  const prefix = preparedPrefix(manifest.id);
  const desired = new Map(
    [...evidence].map(([key, bytes]) => [prefix + key, bytes]),
  );
  await applyWriteSet(
    ctx,
    ctx.maintenance,
    await writeSet(ctx.maintenance, prefix, desired),
  );
  return preparedDigest(
    [...evidence].map(([key, bytes]) => ({key, md5: md5(bytes)})),
  );
}

/**
 * Copy the named inputs to the prefix of the new classification, keep or drop
 * the accepted `prepared/` copy, write the manifest, then delete the old keys.
 * Run again, it finds the target state and deletes any leftover keys.
 */
export async function placeMaterial(
  ctx: Context,
  manifest: SourceManifest,
  valuable: boolean,
  reason: string | undefined,
): Promise<number> {
  const passed = manifest.acceptance?.result === 'passed';
  if (valuable && !manifest.valuable && manifest.accepted && !passed)
    throw new OpError(
      'input',
      'Its accepted evidence was replaced; promote it after its next check passes',
    );
  const target = inputsPrefix(manifest.id, valuable);
  const other = inputsPrefix(manifest.id, !valuable);
  const moved = (entry: InputEntry): InputEntry => ({
    ...entry,
    key: target + file(entry.key),
  });
  const entries = [
    ...manifest.inputs,
    ...manifest.basis,
    ...(manifest.accepted?.basis ?? []),
  ];
  const copied = await copyInputs(ctx, entries, moved);
  await writeManifest(ctx, {
    ...manifest,
    valuable,
    valuable_reason: valuable ? (reason ?? manifest.valuable_reason) : null,
    inputs: manifest.inputs.map(moved),
    basis: manifest.basis.map(moved),
    accepted: await placedAccepted(ctx, manifest, valuable, moved),
  } as SourceManifest);
  const names = new Set(entries.map(entry => file(entry.key)));
  for (const {key} of await ctx.maintenance.list(other))
    if (names.has(file(key))) await ctx.maintenance.delete(key);
  if (!valuable)
    await deletePrefix(ctx, ctx.maintenance, preparedPrefix(manifest.id));
  return copied;
}

/** `accepted` with moved basis keys and the prepared digest of the new classification. */
async function placedAccepted(
  ctx: Context,
  manifest: SourceManifest,
  valuable: boolean,
  moved: (entry: InputEntry) => InputEntry,
) {
  const {accepted} = manifest;
  if (!accepted) return accepted;
  const kept = manifest.valuable ? accepted.prepared : null;
  const prepared = valuable
    ? (kept ?? (await keepAccepted(ctx, manifest)))
    : null;
  return {...accepted, basis: accepted.basis.map(moved), prepared};
}

/** Copy each entry's input to its moved key unless it is already there. */
async function copyInputs(
  ctx: Context,
  entries: readonly InputEntry[],
  moved: (entry: InputEntry) => InputEntry,
): Promise<number> {
  const target = moved({key: ''} as InputEntry).key;
  const present = new Set((await ctx.maintenance.list(target)).map(o => o.key));
  let copied = 0;
  for (const entry of entries) {
    const key = moved(entry).key;
    if (present.has(key)) continue;
    const bytes = await ctx.maintenance.get(entry.key);
    if (!bytes)
      throw new OpError('internal', `Input ${file(entry.key)} is missing`);
    await ctx.maintenance.put(key, bytes);
    present.add(key);
    copied++;
  }
  return copied;
}
