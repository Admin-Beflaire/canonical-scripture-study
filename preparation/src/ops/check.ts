/** `check` (Source Preparation §2.6): the source check and its recording. */
import type {SourceManifest} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import type {Context, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import type {Item} from '../errors.ts';
import {compareEvidence} from '../checks/compare.ts';
import {
  deriveSchemes,
  expectedEvidence,
  readElements,
  requireModule,
  storedEvidence,
  storedRecords,
  verifiedInputs,
} from '../common/evidence.ts';
import {
  makeAbsent,
  requireManifest,
  writeManifest,
} from '../common/manifest.ts';
import {retainInputs} from '../common/retention.ts';
import {keepAccepted} from './placement.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

async function differences(
  ctx: Context,
  manifest: SourceManifest,
): Promise<{items: Item[]; records: Map<string, Rec[]>}> {
  const module = requireModule(ctx, manifest.id);
  const inputs = await verifiedInputs(ctx, manifest, manifest.basis);
  const elements = await readElements(module, inputs);
  const stored = await storedEvidence(ctx, manifest);
  const records = storedRecords(stored);
  const items = compareEvidence(
    await expectedEvidence(ctx, manifest, module, elements),
    stored,
  );
  items.push(...module.adapter.check(elements, records));
  const approved = manifest.approved as {version?: string} | null | undefined;
  if (approved && manifest.identity.version !== approved.version)
    items.push({
      detail: `identity.version is not the approved version ${String(approved.version)}; prepare the pinned inputs first`,
    });
  return {items, records};
}

export const check: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  let manifest = await requireManifest(ctx, step.source!);
  const {force} = args<{force?: boolean}>(step);
  if (manifest.acceptance?.result === 'passed' && !force) {
    await retainInputs(ctx, manifest);
    return {skipped: true};
  }
  if (force) manifest = await makeAbsent(ctx, manifest, true);
  const {items, records} = await differences(ctx, manifest);
  const by = ctx.commit;
  if (items.length) {
    await makeAbsent(ctx, manifest, false, {
      acceptance: {result: 'failed', date: today(ctx), by},
    });
    throw new OpError(
      'check',
      `${items.length} differences from the specification`,
      items,
    );
  }
  const prepared = manifest.valuable ? await keepAccepted(ctx, manifest) : null;
  manifest = await writeManifest(ctx, {
    ...manifest,
    schemes: deriveSchemes(manifest, records),
    acceptance: {result: 'passed', date: today(ctx), by},
    accepted: {
      date: today(ctx),
      by,
      spec: manifest.spec,
      basis: manifest.basis,
      prepared,
    },
  } as SourceManifest);
  await retainInputs(ctx, manifest);
  return {skipped: false};
};
