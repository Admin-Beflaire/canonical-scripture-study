/** `index` (Source Preparation §2.6, D1 §2.10): the only publisher. */
import {
  hasCurrentAcceptance,
  indexSource,
  refreshCatalogue,
} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import {OpError} from '../errors.ts';
import {buildRows} from '../builders/build.ts';
import {requireModule} from '../common/evidence.ts';
import {catalogueRights} from '../common/licences.ts';
import type {AdmittedRef} from '../common/licences.ts';
import {makeAbsent, requireManifest, stores} from '../common/manifest.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

export const index: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  let manifest = await requireManifest(ctx, step.source!);
  if (!hasCurrentAcceptance(manifest))
    throw new OpError(
      'check',
      `${manifest.id} has no passed acceptance; prepare and check it first`,
    );
  const {force} = args<{force?: boolean}>(step);
  if (force) manifest = await makeAbsent(ctx, manifest, false);
  // The catalogue projection reads `rights` resolved from the admitted references; every
  // manifest the indexing functions write keeps the stored references instead.
  const stored = manifest.rights;
  const resolved = {
    ...manifest,
    rights: {
      ...stored,
      ...catalogueRights(
        manifest.id,
        stored as {licences: AdmittedRef[]; notices: string[]},
        ctx.licences,
      ),
    },
  };
  const base = stores(ctx);
  const data = {
    ...base,
    writeManifest: (next: typeof manifest) =>
      base.writeManifest({...next, rights: stored}),
  };
  // Presence means completely indexed: every change that alters rows makes the source absent first.
  if (!force && (await refreshCatalogue(data, resolved, today(ctx))))
    return {skipped: true};
  await indexSource(data, resolved, today(ctx), () => buildRows(ctx, manifest));
  return {skipped: false};
};
