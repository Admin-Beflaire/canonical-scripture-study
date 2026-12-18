/** `acquire` (Source Preparation §2.6): obtain every input before writing anything. */
import type {
  InputEntry,
  SourceManifest,
} from '@css/contracts/src/data/index.ts';
import {instant} from '../context.ts';
import type {Context, SourceModule} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  approvedPins,
  requireApprovedSet,
  requireModule,
} from '../common/evidence.ts';
import {
  inputFile,
  inputName,
  inputsPrefix,
  sha256,
  suppliedKey,
} from '../common/keys.ts';
import {requireManifest, writeManifest} from '../common/manifest.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

interface Args {
  fresh?: boolean;
  files?: {name: string; url: string}[];
  version?: string;
}

interface Wanted {
  name: string;
  url?: string;
}

interface Obtained {
  entry: InputEntry;
  bytes?: Uint8Array;
  staged?: string;
}

/** Scheme and host of each declared input and of `identity.origin`. */
function admittedOrigins(module: SourceModule): string[] {
  const urls = [
    ...module.source.inputs.flatMap(input => (input.url ? [input.url] : [])),
    ...(module.source.identity.origin ? [module.source.identity.origin] : []),
  ];
  return [...new Set(urls.map(url => new URL(url).origin))];
}

async function reuse(ctx: Context, committed: InputEntry): Promise<Obtained> {
  const bytes = await ctx.maintenance.get(committed.key);
  if (!bytes || sha256(bytes) !== committed.sha256)
    throw new OpError(
      'upstream',
      `Committed input ${inputName(committed.key)} no longer matches its SHA-256`,
    );
  return {entry: committed};
}

/**
 * The committed input this acquisition reuses: same name and requested URL,
 * not refreshed by `fresh` (fetched inputs retrieved before the cutoff), and
 * not superseded by an approved pin of other bytes.
 */
function reusable(
  ctx: Context,
  manifest: SourceManifest,
  wanted: Wanted,
  a: Args,
): InputEntry | undefined {
  const committed = manifest.inputs.find(
    entry => inputName(entry.key) === wanted.name && entry.url === wanted.url,
  );
  if (!committed) return undefined;
  const pin = approvedPins(manifest).get(wanted.name);
  if (pin !== undefined && committed.sha256 !== pin) return undefined;
  if (wanted.url && a.fresh && committed.retrieved < ctx.cutoff)
    return undefined;
  return committed;
}

async function obtain(
  ctx: Context,
  manifest: SourceManifest,
  module: SourceModule,
  wanted: Wanted,
  a: Args,
): Promise<Obtained> {
  const committed = reusable(ctx, manifest, wanted, a);
  if (wanted.url && committed) return reuse(ctx, committed);
  // A fetched input is downloaded; a supplied one is read from its staging key.
  const got = wanted.url
    ? await ctx.fetch(wanted.url, admittedOrigins(module))
    : await staged(ctx, manifest, wanted.name, !!committed);
  if (!got) return reuse(ctx, committed!);
  const {bytes, origin} = got;
  const digest = sha256(bytes);
  const pin = approvedPins(manifest).get(wanted.name);
  if (pin !== undefined && pin !== digest)
    throw new OpError(
      'upstream',
      `Input ${wanted.name} differs from its approved pin`,
    );
  const entry: InputEntry = {
    key:
      inputsPrefix(manifest.id, manifest.valuable) +
      inputFile(wanted.name, digest),
    ...(wanted.url ? {url: wanted.url} : {}),
    origin,
    ...(a.version ? {version: a.version} : {}),
    retrieved: instant(ctx),
    sha256: digest,
    bytes: bytes.length,
  };
  return {entry, bytes, staged: 'staged' in got ? got.staged : undefined};
}

/** A newly staged supplied file, or null to reuse its committed copy. */
async function staged(
  ctx: Context,
  manifest: SourceManifest,
  name: string,
  reusable: boolean,
): Promise<{bytes: Uint8Array; origin: string; staged: string} | null> {
  const key = suppliedKey(manifest.id, name);
  const bytes = await ctx.maintenance.get(key);
  if (!bytes) {
    if (reusable) return null;
    throw new OpError('input', `Supplied input ${name} is not staged`);
  }
  if (!manifest.valuable)
    throw new OpError('input', 'Supplied material requires a valuable source');
  return {bytes, origin: 'supplied', staged: key};
}

export const acquire: Handler = async (ctx, step) => {
  const module = requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!);
  if (!(manifest.rights as {admission?: string}).admission)
    throw new OpError('rights', `${manifest.id} has no recorded admission`);
  if (module.source.approved_version && !manifest.approved)
    throw new OpError(
      'rights',
      `${manifest.id} has no recorded approved version`,
    );
  const a = args<Args>(step);
  const wanted: Wanted[] =
    a.files ?? module.source.inputs.map(({name, url}) => ({name, url}));
  requireApprovedSet(
    manifest,
    wanted.map(item => item.name),
  );
  const obtained: Obtained[] = [];
  for (const item of wanted)
    obtained.push(await obtain(ctx, manifest, module, item, a));
  const present = new Set(
    (
      await ctx.maintenance.list(inputsPrefix(manifest.id, manifest.valuable))
    ).map(o => o.key),
  );
  for (const {entry, bytes} of obtained)
    if (bytes && !present.has(entry.key)) {
      await ctx.maintenance.put(entry.key, bytes);
      ctx.counters.objects.put++;
    }
  await writeManifest(ctx, {...manifest, inputs: obtained.map(o => o.entry)});
  for (const {staged} of obtained)
    if (staged) await ctx.maintenance.delete(staged);
  return {
    obtained: obtained.filter(o => o.bytes).length,
    reused: obtained.filter(o => !o.bytes).length,
  };
};
