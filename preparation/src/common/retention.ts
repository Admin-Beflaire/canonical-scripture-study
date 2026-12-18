import type {SourceManifest} from '@css/contracts/src/data/index.ts';
import type {Context} from '../context.ts';
import {inputsPrefix} from './keys.ts';

/**
 * Input retention (Source Preparation §2.5): while acceptance is passed, delete
 * the input keys named by none of `inputs`, `basis` and `accepted.basis`.
 */
export async function retainInputs(
  ctx: Context,
  manifest: SourceManifest,
): Promise<void> {
  if (manifest.acceptance?.result !== 'passed') return;
  const named = new Set(
    [
      ...manifest.inputs,
      ...manifest.basis,
      ...(manifest.accepted?.basis ?? []),
    ].map(entry => entry.key),
  );
  for (const {key} of await ctx.maintenance.list(
    inputsPrefix(manifest.id, manifest.valuable),
  )) {
    if (named.has(key)) continue;
    await ctx.maintenance.delete(key);
    ctx.counters.objects.deleted++;
  }
}
