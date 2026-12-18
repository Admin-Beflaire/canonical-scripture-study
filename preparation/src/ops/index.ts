/** `index` (Source Preparation §2.6, D1 §2.10): the only publisher. */
import {indexSource, refreshCatalogue} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import {OpError} from '../errors.ts';
import {buildRows} from '../builders/build.ts';
import {requireModule} from '../common/evidence.ts';
import {requireManifest, stores} from '../common/manifest.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

export const index: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!);
  if (manifest.acceptance?.result !== 'passed')
    throw new OpError(
      'check',
      `${manifest.id} has no passed acceptance; prepare and check it first`,
    );
  const {force} = args<{force?: boolean}>(step);
  // Presence means completely indexed: every change that alters rows makes the source absent first.
  if (!force && (await refreshCatalogue(stores(ctx), manifest, today(ctx))))
    return {skipped: true};
  await indexSource(stores(ctx), manifest, today(ctx), () =>
    buildRows(ctx, manifest),
  );
  return {skipped: false};
};
