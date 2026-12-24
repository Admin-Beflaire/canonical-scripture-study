/** `record` and `supersede` (Source Preparation §2.6): preserved records with content identities. */
import {parseIdentifier} from '@css/contracts/src/data/index.ts';
import type {SourceManifest} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import type {Context, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import {requireModule} from '../common/evidence.ts';
import {ndjson, recordsKey} from '../common/keys.ts';
import {makeAbsent, requireManifest} from '../common/manifest.ts';
import {putIfChanged} from '../common/objects.ts';
import {contentId, readRecordFile} from '../common/records.ts';
import type {RecordFile} from '../common/records.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

const text = (value: unknown) => typeof value === 'string' && value !== '';
const RETARGET = new Set(['at', 'reads', 'date']);

const has = (line: Rec, checks: Record<string, (value: unknown) => boolean>) =>
  Object.entries(checks).every(([field, check]) => check(line[field]));
const defined = (value: unknown) => value !== undefined;
const object = (value: unknown) => !!value && typeof value === 'object';

/** Required fields per file; a re-targeting correction line names only `id`, `at` and `reads`. */
const REQUIRED = {
  retarget: {at: text, reads: defined},
  corrections: {at: text, field: text, reads: defined, note: text, by: text},
  enrichments: {at: text, e: object, by: text},
  'word-spans': {
    n: text,
    i: Number.isInteger,
    r: text,
    nw: Array.isArray,
    by: text,
  },
};

/** `proposes` of a field that is searched must be a value the search can use. */
function proposable({field, proposes}: Rec): boolean {
  if (proposes === undefined || proposes === null) return true;
  const identifier = (value: unknown) => {
    try {
      return typeof value === 'string' && !!parseIdentifier(value);
    } catch {
      return false;
    }
  };
  if (field === 'lem') return text(proposes);
  if (field === 'id') return identifier(proposes);
  if (field === 'l')
    return Array.isArray(proposes) && proposes.every(identifier);
  return true;
}

function validate(file: RecordFile, line: Rec, tok: string | undefined): void {
  const kind =
    file === 'corrections' && line.id !== undefined ? 'retarget' : file;
  if (!has(line, REQUIRED[kind]))
    throw new OpError('input', `Invalid ${file} line`, [
      {at: String(line.at ?? line.n), detail: 'missing or invalid field'},
    ]);
  if (file === 'corrections' && !proposable(line))
    throw new OpError('input', 'A proposed reading has the wrong form', [
      {at: String(line.at), detail: `proposes for ${String(line.field)}`},
    ]);
  if (file === 'word-spans' && line.tok !== tok)
    throw new OpError(
      'input',
      `Word-span lines must name the module tokenization ${String(tok)}`,
    );
}

/** A correction re-targeted by `id` may change only `at` and `reads`. */
function retarget(existing: Rec, line: Rec): Rec {
  if (existing.status !== 'active')
    throw new OpError(
      'input',
      `Correction ${String(line.id)} is superseded and never changes`,
    );
  for (const key of new Set([...Object.keys(existing), ...Object.keys(line)]))
    if (
      !RETARGET.has(key) &&
      key !== 'id' &&
      line[key] !== undefined &&
      JSON.stringify(line[key]) !== JSON.stringify(existing[key])
    )
      throw new OpError(
        'input',
        `Correction ${String(line.id)} may change only at and reads; supersede it instead`,
        [{at: String(line.at), detail: key}],
      );
  return {...existing, at: line.at, reads: line.reads};
}

/** The file's lines after merging `lines`; existing lines keep their place and date. */
function merge(
  ctx: Context,
  file: RecordFile,
  current: Rec[],
  lines: Rec[],
): Rec[] {
  const result = [...current];
  const at = (key: string) => result.findIndex(line => line.id === key);
  for (const line of lines) {
    if (file === 'word-spans') {
      const i = result.findIndex(old => old.n === line.n && old.i === line.i);
      if (i < 0) result.push(line);
      else result[i] = line;
      continue;
    }
    if (line.id !== undefined) {
      const i = at(String(line.id));
      if (i < 0 || file !== 'corrections')
        throw new OpError('input', `Unknown record id ${String(line.id)}`);
      result[i] = retarget(result[i], line);
      continue;
    }
    const id = contentId(file === 'corrections' ? 'c' : 'e', line);
    if (at(id) >= 0) continue;
    result.push({
      id,
      ...line,
      date: today(ctx),
      ...(file === 'corrections' ? {status: 'active'} : {}),
    });
  }
  return result;
}

export const record: Handler = async (ctx, step) => {
  const module = requireModule(ctx, step.source!);
  let manifest = await requireManifest(ctx, step.source!);
  const {file, lines} = args<{file: RecordFile; lines: Rec[]}>(step);
  for (const line of lines) validate(file, line, module.source.tok);
  const current = await readRecordFile(ctx, manifest.id, file);
  const next = merge(ctx, file, current, lines);
  const bytes = ndjson(next);
  if (JSON.stringify(next) === JSON.stringify(current))
    return {lines: next.length, changed: false};
  manifest = await makeAbsent(ctx, manifest, file !== 'word-spans');
  await putIfChanged(
    ctx,
    ctx.maintenance,
    recordsKey(manifest.id, file),
    bytes,
  );
  return {lines: next.length, changed: true};
};

interface Supersede {
  correction: string;
  by: string | null;
  decision: string;
}

export const supersede: Handler = async (ctx, step) => {
  requireModule(ctx, step.source!);
  const manifest = await requireManifest(ctx, step.source!);
  const a = args<Supersede>(step);
  const lines = await readRecordFile(ctx, manifest.id, 'corrections');
  const target = lines.find(line => line.id === a.correction);
  const entries = (manifest.superseded ?? []) as {
    correction: string;
    decision: string;
  }[];
  const recorded = entries.find(entry => entry.correction === a.correction);
  if (
    !target ||
    (target.status !== 'active' && recorded?.decision !== a.decision)
  )
    throw new OpError('input', `Correction ${a.correction} is not active`);
  if (a.by !== null && !lines.some(line => line.id === a.by))
    throw new OpError('input', `Replacing correction ${a.by} is not recorded`);
  let current: SourceManifest = manifest;
  if (!recorded)
    current = await makeAbsent(ctx, manifest, true, {
      superseded: [
        ...entries,
        {
          correction: a.correction,
          by: a.by,
          decision: a.decision,
          date: today(ctx),
        },
      ],
    });
  const next = lines.map(line =>
    line.id === a.correction ? {...line, status: 'superseded'} : line,
  );
  await putIfChanged(
    ctx,
    ctx.maintenance,
    recordsKey(current.id, 'corrections'),
    ndjson(next),
  );
  return {};
};
