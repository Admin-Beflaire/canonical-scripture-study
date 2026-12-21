/** Manifest reads and whole writes, `makeAbsent` and the Data stores (Source Preparation §2.5). */
import {
  WITHDRAW,
  sourceDatabase,
  validateManifest,
} from '@css/contracts/src/data/index.ts';
import type {
  DataStores,
  SchemeSection,
  SourceManifest,
} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import type {Context} from '../context.ts';
import {OpError} from '../errors.ts';
import {manifestKey, text, utf8} from './keys.ts';
import {putIfChanged, writeSet, applyWriteSet} from './objects.ts';

export async function readManifest(
  ctx: Pick<Context, 'maintenance'>,
  id: string,
): Promise<SourceManifest | null> {
  const bytes = await ctx.maintenance.get(manifestKey(id));
  return bytes ? (JSON.parse(text(bytes)) as SourceManifest) : null;
}

/** Every manifest, for numbering and affected sets. */
export async function readAllManifests(
  ctx: Pick<Context, 'maintenance'>,
): Promise<SourceManifest[]> {
  const keys = (await ctx.maintenance.list('backup/sources/'))
    .map(({key}) => key)
    .filter(key => /^backup\/sources\/[^/]+\/manifest\.json$/.test(key));
  const result: SourceManifest[] = [];
  for (const key of keys) {
    const bytes = await ctx.maintenance.get(key);
    if (bytes) result.push(JSON.parse(text(bytes)) as SourceManifest);
  }
  return result;
}

const comparable = (manifest: SourceManifest) =>
  JSON.stringify({...manifest, changed: null});

/**
 * Write the manifest whole with `changed` set to the date, only when another
 * field differs from the stored manifest; returns the manifest now stored.
 */
export async function writeManifest(
  ctx: Pick<Context, 'maintenance' | 'now' | 'counters'>,
  manifest: SourceManifest,
  stored?: SourceManifest | null,
): Promise<SourceManifest> {
  const current =
    stored === undefined ? await readManifest(ctx, manifest.id) : stored;
  if (current && comparable(current) === comparable(manifest)) return current;
  const next = {...manifest, changed: today(ctx)} as SourceManifest;
  try {
    validateManifest(next);
  } catch (error) {
    throw new OpError('internal', (error as Error).message);
  }
  await putIfChanged(
    ctx,
    ctx.maintenance,
    manifestKey(next.id),
    utf8(JSON.stringify(next, null, 1) + '\n'),
  );
  return next;
}

/**
 * Make the source absent: delete its catalogue row, then write the manifest
 * with `indexed` cleared, `acceptance` cleared when asked, and `changes`,
 * in one write before the first change to evidence or rows.
 */
export async function makeAbsent(
  ctx: Context,
  manifest: SourceManifest,
  clearAcceptance: boolean,
  changes: Partial<SourceManifest> = {},
): Promise<SourceManifest> {
  await sourceDatabase(stores(ctx), manifest).write(WITHDRAW, [manifest.no]);
  return writeManifest(ctx, {
    ...manifest,
    ...changes,
    indexed: null,
    ...(clearAcceptance ? {acceptance: null} : {}),
  } as SourceManifest);
}

/** The Data stores the indexing and division contracts write through. */
export function stores(ctx: Context): DataStores {
  return {
    text: ctx.text,
    saids: ctx.saids,
    async writeManifest(manifest) {
      await writeManifest(ctx, manifest);
    },
    async writeSections(sections: readonly SchemeSection[]) {
      const byScheme = new Map<string, Map<string, Uint8Array>>();
      for (const {key, bytes} of sections) {
        const prefix = key.slice(0, key.lastIndexOf('/') + 1);
        if (!byScheme.has(prefix)) byScheme.set(prefix, new Map());
        byScheme.get(prefix)!.set(key, bytes);
      }
      for (const [prefix, desired] of byScheme) {
        const set = await writeSet(ctx.evidence, prefix, desired);
        await applyWriteSet(ctx, ctx.evidence, {...set, remove: []});
      }
    },
  };
}

/** Require a manifest, and refuse a removed source unless `allowRemoved`. */
export async function requireManifest(
  ctx: Context,
  id: string,
  allowRemoved = false,
): Promise<SourceManifest> {
  const manifest = await readManifest(ctx, id);
  if (!manifest)
    throw new OpError('input', `No manifest for ${id}; register it first`);
  if (manifest.removed && !allowRemoved)
    throw new OpError('rights', `${id} is removed`);
  return manifest;
}
