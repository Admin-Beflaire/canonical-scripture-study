/** `check` (Source Preparation §2.6): the source check and its recording. */
import {
  hasCurrentPreparation,
  type SourceManifest,
} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import type {Context, Rec} from '../context.ts';
import {as, OpError, type Item} from '../errors.ts';
import {
  deriveSchemes,
  evidenceBasis,
  withWitnesses,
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
import {preservedFields, readRecordFile} from '../common/records.ts';
import {retainInputs} from '../common/retention.ts';
import {keepAccepted} from './placement.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

async function differences(
  ctx: Context,
  manifest: SourceManifest,
): Promise<{
  items: Item[];
  records: Map<string, Rec[]>;
  witnesses: Record<string, string>;
}> {
  const module = requireModule(ctx, manifest.id);
  const inputs = await verifiedInputs(ctx, manifest, manifest.basis);
  const {elements, witnesses} = await evidenceBasis(module, inputs);
  const stored = await storedEvidence(ctx, manifest);
  const records = await as('check', () => storedRecords(stored));
  const preserved = preservedFields(
    manifest.kind,
    records,
    await readRecordFile(ctx, manifest.id, 'corrections'),
    await readRecordFile(ctx, manifest.id, 'enrichments'),
  );
  const items = await as('check', () =>
    module.adapter.check(elements, records, {witnesses, preserved}),
  );
  const approved = manifest.approved as {version?: string} | null | undefined;
  if (approved && manifest.identity.version !== approved.version)
    items.push({
      detail: `identity.version is not the approved version ${String(approved.version)}; prepare the pinned inputs first`,
    });
  return {items, records, witnesses};
}

export const check: Handler = async (ctx, step) => {
  const {source} = requireModule(ctx, step.source!);
  let manifest = await requireManifest(ctx, step.source!);
  const {force} = args<{force?: boolean}>(step);
  if (!hasCurrentPreparation(manifest)) {
    if (manifest.acceptance || manifest.indexed)
      await makeAbsent(ctx, manifest, true);
    throw new OpError(
      manifest.spec ? 'check' : 'input',
      `${manifest.id} must be prepared before checking`,
    );
  }
  if (manifest.acceptance?.result === 'passed' && !force) {
    await retainInputs(ctx, manifest);
    return {skipped: true};
  }
  if (force) manifest = await makeAbsent(ctx, manifest, true);
  const by = ctx.commit;
  const {records, witnesses} = await differences(ctx, manifest)
    .then(proof => {
      if (proof.items.length)
        throw new OpError(
          'check',
          `${proof.items.length} differences from the specification`,
          proof.items,
        );
      return proof;
    })
    .catch(async (error: unknown) => {
      if (
        error instanceof OpError &&
        (error.code === 'check' || error.code === 'spec')
      ) {
        try {
          await writeManifest(
            ctx,
            {
              ...manifest,
              acceptance: {result: 'failed', date: today(ctx), by},
            },
            manifest,
          );
        } catch {
          // Preserve the located check failure even if its status cannot be recorded.
        }
      }
      throw error;
    });
  const prepared = manifest.valuable ? await keepAccepted(ctx, manifest) : null;
  manifest = await writeManifest(ctx, {
    ...manifest,
    schemes: deriveSchemes(manifest, records),
    cite: {...withWitnesses(manifest, witnesses), c: source.cite.c},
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
