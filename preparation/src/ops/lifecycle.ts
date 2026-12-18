/** `extract`, `remove` and `cleanup` (Source Preparation §2.6). */
import {readRecords, removeSourceRows} from '@css/contracts/src/data/index.ts';
import type {SourceManifest} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import type {Context, Rec} from '../context.ts';
import {EXTRACT_BYTES} from '../config.ts';
import {OpError} from '../errors.ts';
import {
  readElements,
  requireModule,
  verifiedInputs,
} from '../common/evidence.ts';
import {
  evidencePrefix,
  inputsPrefix,
  preparedPrefix,
  recordsPrefix,
  workPrefix,
} from '../common/keys.ts';
import {
  makeAbsent,
  requireManifest,
  stores,
  writeManifest,
} from '../common/manifest.ts';
import {deletePrefix} from '../common/objects.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

interface ExtractArgs {
  object: string;
  what: 'records' | 'elements';
  from?: string;
  start?: number;
}

/** The output's own JSON beyond its items: field names, brackets and `next`. */
const WRAPPER_BYTES = 64;

/**
 * Take items from `first` while their JSON, with separators and wrapper, fits the smaller of
 * `EXTRACT_BYTES` and the result room; `next` is where the following call starts. An item that
 * does not fit alone fails without output.
 */
function bounded<T>(
  ctx: Context,
  items: readonly T[],
  first: number,
  position: (i: number) => number,
) {
  const limit = Math.min(EXTRACT_BYTES, ctx.room) - WRAPPER_BYTES;
  const taken: T[] = [];
  let size = 0;
  let i = first;
  for (; i < items.length; i++) {
    const bytes = Buffer.byteLength(JSON.stringify(items[i])) + 1;
    if (size + bytes > limit) break;
    taken.push(items[i]);
    size += bytes;
  }
  if (!taken.length && first < items.length)
    throw new OpError(
      'input',
      'The next item does not fit the task result; extract it in a task of its own',
    );
  return {taken, ...(i < items.length ? {next: position(i)} : {})};
}

export const extract: Handler = async (ctx, step) => {
  const module = requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!);
  const a = args<ExtractArgs>(step);
  if (a.what === 'records') {
    const key = `${evidencePrefix(manifest.kind, manifest.id)}${a.object}.ndjson`;
    const bytes = await ctx.evidence.get(key);
    if (!bytes) throw new OpError('input', `No stored object ${a.object}`);
    const lines = readRecords(bytes);
    const first =
      a.start !== undefined
        ? lines.findIndex(line => line.offset === a.start)
        : a.from !== undefined
          ? lines.findIndex(
              line => line.record.r === a.from || line.record.id === a.from,
            )
          : 0;
    if (first < 0)
      throw new OpError(
        'input',
        a.start !== undefined
          ? 'start is not a record start'
          : `No record ${a.from}`,
      );
    const {taken, next} = bounded(ctx, lines, first, i => lines[i].offset);
    return {
      records: taken.map(line => line.record),
      ...(next === undefined ? {} : {next}),
    };
  }
  const inputs = await verifiedInputs(ctx, manifest, manifest.inputs);
  const elements = (await readElements(module, inputs)).filter(
    e => e.object === a.object,
  );
  const first =
    a.start ??
    (a.from !== undefined
      ? elements.findIndex(e => e.at === a.from || e.r === a.from)
      : 0);
  if (first < 0 || first > elements.length)
    throw new OpError('input', 'No such element');
  const {taken, next} = bounded(ctx, elements, first, i => i);
  return {elements: taken, ...(next === undefined ? {} : {next})};
};

export const remove: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  let manifest = await requireManifest(ctx, step.source!, true);
  const {decision} = args<{decision: string}>(step);
  const removed = manifest.removed as {decision?: string} | null | undefined;
  if (removed && removed.decision !== decision)
    throw new OpError(
      'input',
      `${manifest.id} was removed by another decision`,
    );
  if (!removed)
    manifest = await makeAbsent(ctx, manifest, true, {
      removed: {date: today(ctx), decision, task: ctx.task},
    } as Partial<SourceManifest>);
  await removeSourceRows(stores(ctx), manifest);
  return {};
};

export const cleanup: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!, true);
  const a = args<{purge?: boolean; decision?: string}>(step);
  if (!manifest.removed)
    throw new OpError('input', `${manifest.id} is not removed`);
  await deletePrefix(
    ctx,
    ctx.evidence,
    evidencePrefix(manifest.kind, manifest.id),
  );
  await deletePrefix(ctx, ctx.maintenance, workPrefix(manifest.id));
  if (!a.purge) return {};
  const removed = manifest.removed as {date: string} & Rec;
  await writeManifest(ctx, {
    ...manifest,
    inputs: [],
    basis: [],
    accepted: null,
    valuable: false,
    valuable_reason: null,
    removed: {
      ...removed,
      purged: (removed.purged as Rec | undefined) ?? {
        date: today(ctx),
        decision: a.decision,
      },
    },
  } as SourceManifest);
  for (const prefix of [
    recordsPrefix(manifest.id),
    inputsPrefix(manifest.id, true),
    preparedPrefix(manifest.id),
  ])
    await deletePrefix(ctx, ctx.maintenance, prefix);
  return {purged: true};
};
