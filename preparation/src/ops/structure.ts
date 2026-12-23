/** `division` and `scheme` (Source Preparation §2.6, D1 §3.5): shared structure changes. */
import {
  buildUnitRows,
  changeDivision,
  changeScheme,
  compareLabels,
  isBook,
  loadDivision,
  parseLabel,
} from '@css/contracts/src/data/index.ts';
import type {MapLine, Unit} from '@css/contracts/src/data/index.ts';
import type {Context, Rec} from '../context.ts';
import {OpError, as} from '../errors.ts';
import {divisionKey, parseNdjson, schemeKey} from '../common/keys.ts';
import {readAllManifests, readManifest} from '../common/manifest.ts';
import {
  readElements,
  requireModule,
  verifiedInputs,
} from '../common/evidence.ts';
import {
  divisionStores,
  divisionsInScheme,
  readDivisionMeta,
  readMap,
  readMaps,
  readSchemeMeta,
  readUnits,
  writeJson,
} from '../common/structure.ts';
import type {DivisionMeta, SchemeMeta} from '../common/structure.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

/** Attribution of divisions and map exceptions determined by the AI (Source Records §2.5). */
const AI = 'CSS-AI';
const ids = (list: readonly {id: string}[]) => list.map(m => m.id);

interface DivisionArgs {
  division: string;
  units?: Unit[];
  file?: true;
  scheme?: string;
  basis?: string;
  books?: string[];
}

/** The first verse label of a unit. */
function firstLabel(unit: Unit): string {
  const first = unit.r?.[0]?.[0];
  if (typeof first !== 'string')
    throw new OpError('division', `Unit ${String(unit.u)} has no range`);
  return first;
}

/** Keep the blocks of other books, replace those of `books`, in canonical order. */
function merged(
  stored: readonly Unit[],
  units: readonly Unit[],
  books: readonly string[],
): Unit[] {
  for (const unit of units)
    if (!books.includes(parseLabel(firstLabel(unit)).book))
      throw new OpError(
        'division',
        `Unit ${unit.u} starts outside the listed books`,
      );
  const kept = stored.filter(
    unit => !books.includes(parseLabel(firstLabel(unit)).book),
  );
  return [...kept, ...units].sort((a, b) =>
    compareLabels(firstLabel(a), firstLabel(b)),
  );
}

/** The stored division's scheme, or the given one for a new division. */
async function divisionScheme(ctx: Context, a: DivisionArgs) {
  const meta = await readDivisionMeta(ctx, a.division);
  const stored = (await readUnits(ctx, a.division)) ?? undefined;
  const scheme = a.scheme ?? meta?.scheme;
  if (!scheme)
    throw new OpError(
      'input',
      `Division ${a.division} is not stored; give its units`,
    );
  if (meta && meta.scheme !== scheme)
    throw new OpError('division', 'A division keeps its scheme');
  return {meta, stored, scheme, maps: await readMaps(ctx, [scheme])};
}

const UNIT = /^[^\s]+$/;
function checkUnits(units: readonly Unit[], books: readonly string[]): void {
  for (const book of books)
    if (!isBook(book)) throw new OpError('division', `Unknown book ${book}`);
  for (const unit of units)
    if (
      typeof unit.u !== 'string' ||
      !UNIT.test(unit.u) ||
      typeof unit.name !== 'string' ||
      typeof unit.by !== 'string' ||
      !Array.isArray(unit.r)
    )
      throw new OpError('division', 'Invalid unit line', [
        {at: String(unit.u), detail: 'needs u, name, r and by'},
      ]);
}

/** The units a step gives: its own, or those of `books` in the committed units file. */
async function givenUnits(
  ctx: Context,
  a: DivisionArgs,
): Promise<Unit[] | undefined> {
  if (!a.file) return a.units;
  const bytes = ctx.divisionFile(a.division);
  if (!bytes)
    throw new OpError(
      'input',
      `collection/divisions/${a.division}.ndjson is not in the application commit`,
    );
  return as('division', () => {
    const units = parseNdjson(bytes) as unknown as Unit[];
    checkUnits(units, a.books!);
    const book = (unit: Unit) => parseLabel(firstLabel(unit)).book;
    const supplied = new Set(units.map(book));
    const missing = a.books!.filter(name => !supplied.has(name));
    // A book the file lacks would lose its stored blocks unnoticed.
    if (missing.length)
      throw new OpError(
        'input',
        `The units file has no block of ${missing.join(', ')}`,
      );
    return units.filter(unit => a.books!.includes(book(unit)));
  });
}

export const division: Handler = async (ctx, step) => {
  const a = args<DivisionArgs>(step);
  const units = await givenUnits(ctx, a);
  const {meta, stored, scheme, maps} = await divisionScheme(ctx, a);
  if (!units) {
    if (!stored)
      throw new OpError('input', `Division ${a.division} has no stored units`);
    const reload = {id: a.division, scheme, units: stored};
    await as('division', () =>
      loadDivision(divisionStores(ctx), reload, maps, ctx.list),
    );
    return {affected: []};
  }
  const books = a.books!;
  checkUnits(units, books);
  const next = {
    id: a.division,
    scheme,
    units: merged(stored ?? [], units, books),
  };
  await as('division', () =>
    buildUnitRows(next.id, scheme, next.units, maps, ctx.list),
  );
  const old = stored && {id: a.division, scheme, units: stored};
  const affected = await changeDivision(
    divisionStores(ctx),
    old,
    next,
    await readAllManifests(ctx),
    maps,
    ctx.list,
  );
  await writeJson(ctx, divisionKey(a.division, 'division.json'), {
    division: a.division,
    scheme,
    books: [...new Set([...(meta?.books ?? []), ...books])].sort(),
    basis: a.basis ?? meta?.basis,
    by: meta?.by ?? AI,
  } satisfies Partial<DivisionMeta>);
  return {
    affected: ids(affected),
    ...(a.file && {units: units.length}),
  };
};

interface SchemeArgs {
  scheme: string;
  name?: string;
  basis?: string;
  tok?: string;
  set?: Rec[];
  remove?: [string, number][];
  from?: string;
}

const lineKey = (line: MapLine) => `${line.n}#${line.i ?? 0}`;

/** A reader label of a map line; a malformed one fails as `division`. */
function mapLabel(native: string, label: string, role: 'reader' | 'native') {
  try {
    return parseLabel(label);
  } catch {
    throw new OpError('division', `Map line has a malformed ${role} label`, [
      {at: native, detail: `${role} label`},
    ]);
  }
}

const validFragment = (line: Rec) =>
  (line.i === undefined && line.nw === undefined) ||
  (Number.isSafeInteger(line.i) &&
    Number(line.i) > 0 &&
    Array.isArray(line.nw) &&
    line.nw.length === 2 &&
    line.nw.every(Number.isSafeInteger) &&
    line.nw[0] >= 0 &&
    line.nw[1] > line.nw[0]);

function checkLine(ctx: Context, line: Rec): MapLine {
  const ok =
    typeof line.n === 'string' &&
    (line.r === null || typeof line.r === 'string') &&
    validFragment(line);
  if (!ok)
    throw new OpError('division', 'Invalid map line', [
      {at: String(line.n), detail: 'needs n, r and, for a fragment, i and nw'},
    ]);
  const map = line as unknown as MapLine;
  const reader = map.r;
  if (reader !== null) {
    const {book, chapter, verse} = mapLabel(map.n, reader, 'reader');
    if (
      !ctx.list[book]?.some(
        ([c, verses]) => c === chapter && verses.includes(verse ?? ''),
      )
    )
      throw new OpError(
        'division',
        'Map line names a reader label outside the NRSVA list',
        [{at: map.n, detail: reader}],
      );
  }
  if (mapLabel(map.n, map.n, 'native').verse === undefined)
    throw new OpError('division', 'Map line needs a native verse', [
      {at: map.n, detail: 'native label'},
    ]);
  return map;
}

/** Order lines by reader verse (native label where unmapped), then native label and fragment. */
function ordered(lines: Iterable<MapLine>): MapLine[] {
  return [...lines].sort(
    (a, b) =>
      compareLabels(a.r ?? a.n, b.r ?? b.n) ||
      compareLabels(a.n, b.n) ||
      (a.i ?? 0) - (b.i ?? 0),
  );
}

async function supplied(ctx: Context, from: string): Promise<MapLine[]> {
  const module = requireModule(ctx, from);
  const manifest = await readManifest(ctx, from);
  if (!manifest || !module.adapter.correspondences)
    throw new OpError('input', `${from} supplies no correspondences`);
  const elements = await readElements(
    module,
    await verifiedInputs(ctx, manifest, manifest.inputs),
  );
  return as('division', () => module.adapter.correspondences!(elements));
}

/** The stored scheme identity with the given fields; a new scheme needs all three. */
async function schemeMeta(ctx: Context, a: SchemeArgs): Promise<SchemeMeta> {
  const meta = await readSchemeMeta(ctx, a.scheme);
  const next = {
    scheme: a.scheme,
    name: a.name ?? meta?.name,
    basis: a.basis ?? meta?.basis,
    tok: a.tok ?? meta?.tok,
    by: meta?.by ?? AI,
  };
  if (!next.name || !next.basis || !next.tok)
    throw new OpError('input', 'A new scheme needs name, basis and tok');
  return next as SchemeMeta;
}

/** Stored lines, less `remove`, with `set` and the supplied correspondences merged by `(n, i)`. */
async function mergedMap(
  ctx: Context,
  a: SchemeArgs,
  old: readonly MapLine[],
): Promise<MapLine[]> {
  const lines = new Map(old.map(line => [lineKey(line), line]));
  for (const [n, i] of a.remove ?? []) lines.delete(`${n}#${i}`);
  const validated = new Set<string>();
  const added = [
    ...(a.set ?? []),
    ...(a.from ? await supplied(ctx, a.from) : []),
  ];
  for (const record of added) {
    const line = checkLine(ctx, record as unknown as Rec);
    const key = lineKey(line);
    lines.set(key, line);
    validated.add(key);
  }
  for (const [key, line] of lines)
    if (!validated.has(key)) checkLine(ctx, line as unknown as Rec);
  return ordered(lines.values());
}

export const scheme: Handler = async (ctx, step) => {
  const a = args<SchemeArgs>(step);
  if (a.scheme === 'nrsva') throw new OpError('input', 'nrsva is built in');
  const meta = await schemeMeta(ctx, a);
  const old = (await readMap(ctx, a.scheme)) ?? undefined;
  const next = await mergedMap(ctx, a, old ?? []);
  const divisions = await divisionsInScheme(ctx, a.scheme);
  const maps = new Map([[a.scheme, next]]);
  await as('division', () =>
    divisions.map(d => buildUnitRows(d.id, a.scheme, d.units, maps, ctx.list)),
  );
  const manifests = await readAllManifests(ctx);
  const affected = await changeScheme(
    divisionStores(ctx),
    a.scheme,
    old,
    next,
    manifests,
    divisions,
    maps,
    ctx.list,
  );
  await writeJson(ctx, schemeKey(a.scheme, 'scheme.json'), meta);
  return {affected: ids(affected), lines: next.length};
};
