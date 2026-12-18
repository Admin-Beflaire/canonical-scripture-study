/** `prepare` and `restore` (Source Preparation §2.6). */
import type {SourceManifest} from '@css/contracts/src/data/index.ts';
import type {Context} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  expectedEvidence,
  readElements,
  requireModule,
  verifiedInputs,
} from '../common/evidence.ts';
import {evidencePrefix, preparedPrefix} from '../common/keys.ts';
import {
  makeAbsent,
  requireManifest,
  writeManifest,
} from '../common/manifest.ts';
import {applyWriteSet, isEmpty, writeSet} from '../common/objects.ts';
import type {Handler} from './types.ts';

/** The version the inputs were obtained as, or the approved version. */
function inputVersion(manifest: SourceManifest): string | undefined {
  const approved = manifest.approved as {version?: string} | null | undefined;
  if (approved?.version) return approved.version;
  const versions = [
    ...new Set(manifest.inputs.flatMap(entry => entry.version ?? [])),
  ];
  return versions.length ? versions.join(' / ') : undefined;
}

export const specOf = (ctx: Context, id: string) =>
  `preparation/sources/${id}@${ctx.commit}`;

export const prepare: Handler = async (ctx, step) => {
  const module = requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!);
  const inputs = await verifiedInputs(ctx, manifest, manifest.inputs);
  const elements = await readElements(module, inputs);
  const desired = await expectedEvidence(ctx, manifest, module, elements);
  const prefix = evidencePrefix(manifest.kind, manifest.id);
  const set = await writeSet(ctx.evidence, prefix, desired);
  const version = inputVersion(manifest) ?? manifest.identity.version;
  const identity = {
    ...manifest.identity,
    ...(version === undefined ? {} : {version}),
  };
  if (isEmpty(set)) {
    ctx.counters.objects.unchanged += set.unchanged;
    const passed = manifest.acceptance?.result === 'passed';
    await writeManifest(ctx, {
      ...manifest,
      identity,
      ...(passed
        ? {}
        : {spec: specOf(ctx, manifest.id), basis: manifest.inputs}),
    } as SourceManifest);
    return {changed: false};
  }
  await makeAbsent(ctx, manifest, true, {
    spec: specOf(ctx, manifest.id),
    basis: manifest.inputs,
    identity,
  } as Partial<SourceManifest>);
  await applyWriteSet(ctx, ctx.evidence, set);
  return {changed: true};
};

export const restore: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!);
  const accepted = manifest.accepted;
  if (!manifest.valuable || !accepted?.prepared)
    throw new OpError('input', `${manifest.id} has no accepted prepared copy`);
  const copies = preparedPrefix(manifest.id);
  const prefix = evidencePrefix(manifest.kind, manifest.id);
  const prepared = await ctx.maintenance.list(copies);
  const current = new Map(
    (await ctx.evidence.list(prefix)).map(o => [o.key, o.etag]),
  );
  const differing = prepared.filter(
    o => current.get(o.key.slice(copies.length)) !== o.etag,
  );
  const names = new Set(prepared.map(o => o.key.slice(copies.length)));
  const extra = [...current.keys()].filter(key => !names.has(key));
  const recipe =
    manifest.spec !== accepted.spec ||
    JSON.stringify(manifest.basis) !== JSON.stringify(accepted.basis);
  if (!differing.length && !extra.length && !recipe) return {changed: false};
  await makeAbsent(ctx, manifest, true, {
    spec: accepted.spec,
    basis: accepted.basis,
  });
  for (const {key} of differing) {
    const bytes = await ctx.maintenance.get(key);
    if (!bytes)
      throw new OpError('internal', 'Prepared copy disappeared during restore');
    await ctx.evidence.put(key.slice(copies.length), bytes);
    ctx.counters.objects.put++;
  }
  await applyWriteSet(ctx, ctx.evidence, {
    put: [],
    remove: extra,
    unchanged: 0,
  });
  return {changed: true};
};
