/**
 * `passage` (Study MCP §2.5): one window of references, L2/L3 with map
 * sections, L4 units, and the records of the range plan in total order.
 */
import {
  compareLabels,
  entryKey,
  correctedWord,
  lemmaForms,
  type MapLine,
} from '@css/contracts/src/data/index.ts';
import {StudyError, changed, invalid, type Call} from '../context.ts';
import {idFilter, lookups, type Lookup, type Row} from '../db.ts';
import {
  Arr,
  Obj,
  compareKeys,
  json,
  SKIP,
  Leaf,
  type Draft,
  type Item,
  type Key,
  type Node,
  utf8,
} from '../envelope.ts';
import {Reader, type Line} from '../evidence.ts';
import {
  checkSize,
  nativeChapters,
  parseRef,
  readerChapters,
  readerVerses,
  runs,
  type Ref,
} from '../refs.ts';
import {codeParts} from './aid-keys.ts';
import {
  absence,
  checkKey,
  list,
  page,
  putRules,
  putSource,
  type Op,
} from './common.ts';
import {
  collectNative,
  collectReader,
  finish,
  readerGaps,
  throughMap,
  unpack,
  type Passage,
  type Span,
  type Text,
} from './passage-plan.ts';

export interface PassageArgs {
  refs: string[];
  sources?: string[];
  context?: 'block' | 'none';
  detail?: 'standard' | 'text' | 'full';
  keys?: boolean;
  ns?: string[];
  /** The sources expected for a reference, named in `none` when absent; the requested ones when not given. */
  expect?: (ref: Ref) => readonly string[];
  /** Whether the units of the verses come along; `false` where the caller gives them itself. */
  units?: boolean;
}

interface Planned {
  ref: Ref;
  chapters: string[];
  lines: readonly MapLine[] | null;
  natives: string[];
  resolved: Map<string, {r: string | null}[]>;
}

const chapterOf = (label: string) => label.split('.').slice(0, 2).join('.');

/** One reference's chapters and the native verses known before the lookups. */
async function planOne(call: Call, reader: Reader, ref: Ref): Promise<Planned> {
  if (!ref.scheme) {
    const natives = readerVerses(ref);
    const chapters = readerChapters(ref).map(([c]) => c);
    checkSize(ref, chapters.length, natives.length, call.bounds);
    return {ref, chapters, lines: null, natives, resolved: new Map()};
  }
  const section = await reader.section(ref.scheme, ref.book);
  const lines = section && section.lines;
  const resolved = section?.natives(ref) ?? [];
  const natives = resolved.map(r => r.native);
  return {
    ref,
    chapters: nativeChapters(ref, natives, !!lines, call.bounds),
    lines,
    natives,
    resolved: new Map(resolved.map(r => [r.native, r.lines])),
  };
}

/**
 * The references of this call from `start`, up to `end`, within the chapter,
 * verse and read bounds, by what is known before the lookups; `resolve` checks
 * the verses again against the native labels the lookups add. Every call plans
 * this way, a resumed one too. A reference beyond a bound is refused when it is
 * the first and otherwise left to the next call.
 */
async function plan(
  call: Call,
  reader: Reader,
  refs: Ref[],
  start: number,
  end: number,
) {
  const {MAX_CHAPTERS, MAX_VERSES, MAX_READ_BYTES} = call.bounds;
  const planned: Planned[] = [];
  let chapters = 0;
  let verses = 0;
  for (let i = start; i < end; i++) {
    let p: Planned;
    try {
      p = await planOne(call, reader, refs[i]);
    } catch (error) {
      if (
        i > start &&
        error instanceof StudyError &&
        error.code === 'invalid_input'
      )
        break;
      throw error;
    }
    if (i > start && call.stats.bytes > MAX_READ_BYTES) break;
    const count = Math.max(p.natives.length, 1);
    if (
      i > start &&
      (chapters + p.chapters.length > MAX_CHAPTERS ||
        verses + count > MAX_VERSES)
    )
      break;
    chapters += p.chapters.length;
    verses += count;
    planned.push(p);
  }
  return planned;
}

const unique = (values: readonly string[]) => [...new Set(values)];

type Statement = [Lookup, (string | null)[]];
type Packed = ReturnType<typeof unpack>;

/** One TEXT_DB batch: L2 for all reader chapters and one L3 per native scheme. */
async function firstLookups(
  call: Call,
  ids: string | null,
  planned: Planned[],
) {
  const schemes = unique(
    planned.flatMap(p => (p.ref.scheme ? [p.ref.scheme] : [])),
  );
  const readerChs = unique(
    planned.flatMap(p => (p.ref.scheme ? [] : p.chapters)),
  );
  const chaptersOf = (scheme: string) =>
    unique(planned.flatMap(p => (p.ref.scheme === scheme ? p.chapters : [])));
  const statements: Statement[] = [
    ...(readerChs.length
      ? [['L2', [ids, JSON.stringify(readerChs)]] as Statement]
      : []),
    ...schemes.map(
      s => ['L3', [ids, JSON.stringify(chaptersOf(s)), s]] as Statement,
    ),
  ];
  const results = (await lookups(call, 'text', statements)).map(rows =>
    rows.map(unpack),
  );
  const l2 = readerChs.length ? results.shift()! : [];
  return {l2, l3: new Map(schemes.map((s, i) => [s, results[i]]))};
}

function readerPassage(p: Planned, l2: Packed[], context: boolean): Passage {
  const passage: Passage = {ref: p.ref, texts: new Map()};
  const want = new Set(p.natives);
  const rows = l2.filter(r => p.chapters.includes(r.ch));
  const held = collectReader(passage, rows, label => want.has(label), context);
  for (const t of passage.texts.values())
    readerGaps(t, p.natives, held.get(t.source.no));
  return passage;
}

/** A native reference: its scheme's texts, native gaps, and the reader verses to read through the map. */
function nativePassage(p: Planned, rows: Packed[], context: boolean) {
  const passage: Passage = {ref: p.ref, texts: new Map()};
  const held = collectNative(
    passage,
    rows.filter(r => p.chapters.includes(r.ch)),
    p.ref,
    context,
  );
  const any = new Set([...held.values()].flatMap(s => [...s]));
  const labels = [p.ref.from, p.ref.to].filter(l => l.split('.').length === 3);
  const natives = unique([...p.natives, ...any, ...labels]).sort(compareLabels);
  for (const t of passage.texts.values())
    t.gaps.push(
      ...runs(
        natives.filter(n => !held.get(t.source.no)?.has(n)),
        natives,
      ),
    );
  const readers = p.lines
    ? throughMap(
        passage,
        natives.filter(n => !any.has(n)),
        p.lines,
        p.resolved as never,
      )
    : [];
  return {passage, readers, count: natives.length};
}

/** The sources that were asked for and have nothing of the passage. */
function lacking(passage: Passage, {expect, sources}: PassageArgs) {
  const present = new Set([...passage.texts.values()].map(t => t.source.id));
  const wanted = expect?.(passage.ref) ?? sources ?? [];
  return wanted.filter(id => !present.has(id));
}

/** Resolve the window's references into passages: texts, gaps, map and absence. */
async function resolve(
  call: Call,
  args: PassageArgs,
  planned: Planned[],
  resumed: boolean,
) {
  const ids = idFilter(args.sources);
  const context = (args.context ?? 'block') === 'block';
  const {l2, l3} = await firstLookups(call, ids, planned);
  const resolved = planned.map(p => {
    if (!p.ref.scheme) {
      const passage = readerPassage(p, l2, context);
      return {passage, readers: [] as string[], count: p.natives.length};
    }
    return nativePassage(p, l3.get(p.ref.scheme)!, context);
  });
  // The native labels the lookups add count against the verse bound too.
  let total = 0;
  const kept = resolved.findIndex(
    r => (total += Math.max(r.count, 1)) > call.bounds.MAX_VERSES,
  );
  // A resumed reference that no longer fits alone changed with the evidence.
  if (kept === 0 && resumed) throw changed('reference bound');
  if (kept === 0) checkSize(planned[0].ref, 0, resolved[0].count, call.bounds);
  if (kept > 0) resolved.length = kept;
  const missing: [string, string][] = [];
  for (const {passage} of resolved)
    if (!passage.ref.scheme && !readerVerses(passage.ref).length)
      missing.push([passage.ref.text, 'not_reader']);
  await viaMap(
    call,
    ids,
    resolved.flatMap(r =>
      r.readers.length ? [[r.passage, r.readers] as [Passage, string[]]] : [],
    ),
    context,
  );
  const passages = resolved.map(r => r.passage);
  for (const passage of passages) {
    if (!passage.texts.size && !missing.some(m => m[0] === passage.ref.text))
      missing.push([passage.ref.text, 'none']);
    const none = lacking(passage, args);
    if (none.length) passage.none = none;
    passage.texts = new Map([...passage.texts].sort(([a], [b]) => a - b));
    for (const t of passage.texts.values()) finish(t);
  }
  return {passages, missing};
}

/** The second L2: reader verses of native verses no source of their scheme holds. */
async function viaMap(
  call: Call,
  ids: string | null,
  pending: [Passage, string[]][],
  context: boolean,
) {
  if (!pending.length) return;
  const chapters = unique(
    pending.flatMap(([, readers]) => readers.map(chapterOf)),
  );
  const [rows] = await lookups(call, 'text', [
    ['L2', [ids, JSON.stringify(chapters)]],
  ]);
  const packed = rows.map(unpack);
  for (const [passage, readers] of pending) {
    const before = new Set(passage.texts.keys());
    const want = new Set(readers);
    const held = collectReader(
      passage,
      packed.filter(r => readers.some(v => chapterOf(v) === r.ch)),
      label => want.has(label),
      context,
    );
    for (const t of passage.texts.values())
      if (!before.has(t.source.no))
        readerGaps(t, readers, held.get(t.source.no));
  }
}

/** The units of the requested verses: whole beside their context, otherwise in outline. */
async function units(call: Call, passages: Passage[], args: PassageArgs) {
  const keys = unique(
    passages.flatMap(p =>
      [...p.texts.values()].flatMap(t =>
        t.req.flatMap(r => (r[2] ? [r[2]] : [])),
      ),
    ),
  );
  if (args.units === false || !keys.length) return new Map<string, string>();
  const [rows] = await lookups(call, 'text', [['L4', [JSON.stringify(keys)]]]);
  const entry = args.context === 'none' ? unitOutline : unitEntry;
  return new Map(rows.map((row: Row) => [String(row.unit), entry(row)]));
}

/** What the verses alone do not show: where their unit runs and the blocks it is linked to. */
function unitOutline(row: Row): string {
  const links = JSON.parse(String(row.links ?? '[]')) as Fields[];
  return JSON.stringify({
    name: row.name,
    r: JSON.parse(String(row.r)) as unknown,
    ...(links.length && {
      links: links.map(({name, refs}) => ({name, refs})),
    }),
  });
}

function unitEntry(row: Row): string {
  const fields = [`"name":${JSON.stringify(row.name)}`, `"r":${String(row.r)}`];
  if (row.sub !== null) fields.push(`"sub":${String(row.sub)}`);
  if (row.links !== null) fields.push(`"links":${String(row.links)}`);
  fields.push(`"by":${JSON.stringify(row.by)}`);
  return `{${fields.join(',')}}`;
}

type Fields = Record<string, unknown>;

/** Word fields whose identifiers `l` already holds; `full` keeps them. */
const REPEATS = ['ss', 'root'];
/** Word analysis the text view leaves out as well. */
const ANALYSIS = ['lem', 'l', 'm', 'g', 'a', 'tr', 'tags', 'alt', 'conj'];
/** Word fields stated once per verse where most words share the value. */
const SHARED = ['w', 'type', 'ref'];

const without = (value: Fields, names: string[]) =>
  Object.fromEntries(
    Object.entries(value).filter(([name]) => !names.includes(name)),
  );

/**
 * A word without what only its position says: a `ref` without its word number
 * and type, kept only when it names another numbering in brackets, and a `conj`
 * that only numbers the word, not linking it to another.
 */
function withoutNumber(word: Fields): Fields {
  const rest = {...word};
  if (typeof rest.ref === 'string' && rest.ref.includes('#')) {
    const verse = rest.ref.slice(0, rest.ref.indexOf('#'));
    if (/[([{]/.test(verse)) rest.ref = verse;
    else delete rest.ref;
  }
  if (typeof rest.conj === 'string' && /^#\d+$/.test(rest.conj))
    delete rest.conj;
  return rest;
}

/** Take each shared field's most frequent value off the words, when every word has the field. */
function liftUsual(words: Fields[]): Fields | undefined {
  const usual: Fields = {};
  for (const name of SHARED) {
    if (!words.length || !words.every(word => name in word)) continue;
    const counts = new Map<string, number>();
    for (const word of words) {
      const value = JSON.stringify(word[name]);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    let common = '';
    for (const [value, count] of counts)
      if (count > (counts.get(common) ?? 0)) common = value;
    usual[name] = JSON.parse(common);
    for (const word of words)
      if (JSON.stringify(word[name]) === common) delete word[name];
  }
  return Object.keys(usual).length ? usual : undefined;
}

/** Identifier schemes that go without saying in a word's row. */
const UNSAID = /^(?:strong|morph-heb|morph-grk):/;
/** The analysis a row gives by position after the wording. */
const COLUMNS = ['t', 'lem', 'l', 'm', 'tr'];

/**
 * Whether `tags` adds to the lemma and identifiers: a main part, in braces, of
 * another lemma or with a sense or name after it.
 */
function tagsAdd({tags, lem}: Fields): boolean {
  if (typeof tags !== 'string') return tags !== undefined;
  const parts = [...tags.matchAll(/\{[^=}]*=([^=}]*)=([^}]*)\}/g)];
  return (
    !parts.length || parts.some(([, form, sense]) => form !== lem || sense)
  );
}

/**
 * An analysed word as a row: wording, lemma, identifiers, morphology and
 * transliteration by position, then its other fields. A word whose analysis
 * does not have that form stays as it is.
 */
function row(word: Fields): Fields | unknown[] {
  const {t, lem, l, m, tr} = word;
  const plain =
    [t, lem, m].every(value => typeof value === 'string') &&
    (tr === undefined || typeof tr === 'string') &&
    Array.isArray(l) &&
    l.every(id => typeof id === 'string' && !id.includes(' '));
  if (!plain) return word;
  const short = (id: string) => id.replace(UNSAID, '');
  const others = without(word, tagsAdd(word) ? COLUMNS : [...COLUMNS, 'tags']);
  return [
    t,
    lem,
    (l as string[]).map(short).join(' '),
    short(m as string),
    ...(tr === undefined ? [] : [tr]),
    ...(Object.keys(others).length ? [others] : []),
  ];
}

/**
 * A verse record as delivered short of `full` (Study MCP §2.5): the word
 * fields that repeat others are left out and the usual witnesses, type and
 * other numbering are stated once. An analysed word is a row. The text view
 * leaves out the word analysis, and a word that then has only its wording is
 * that string. Words keep their positions.
 */
export function shortView(record: Fields, text: boolean): string {
  if (!Array.isArray(record.w)) return JSON.stringify(record);
  const drop = text ? [...REPEATS, ...ANALYSIS] : REPEATS;
  const words = (record.w as Fields[]).map(word => {
    const rest = without(withoutNumber(word), drop);
    if (text && Array.isArray(rest.v))
      rest.v = (rest.v as Fields[]).map(v => without(v, ['lem', 'l', 'm']));
    return rest;
  });
  const usual = liftUsual(words);
  const others = without(record, ['r', 'w']);
  const {r} = record;
  return JSON.stringify({
    r,
    ...(usual ? {usual} : {}),
    w: text
      ? words.map(word => (Object.keys(word).join() === 't' ? word.t : word))
      : words.map(row),
    ...others,
  });
}

interface Reading {
  l?: string[];
  m?: string;
  lem?: string;
}
interface Word extends Reading {
  v?: Reading[];
  a?: Reading[];
}

/** Language-aid keys of a requested verse, within its partial word ranges. */
export function verseKeys(
  record: Record<string, unknown>,
  spans: [number, number][] | null,
  ns?: string[],
): string[] {
  const keys: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    try {
      const key = entryKey(value);
      if (!ns || ns.includes(key.slice(0, key.indexOf(':'))))
        keys.push(...codeParts(key));
    } catch {
      // A value outside a registered namespace is not a key.
    }
  };
  const reading = (r: Reading) => {
    for (const id of r.l ?? []) add(id);
    add(r.m);
    for (const form of lemmaForms(r.lem ?? '')) add(`lemma:${form}`);
  };
  for (const [i, word] of ((record.w ?? []) as Word[]).entries()) {
    if (spans && !spans.some(([a, b]) => i >= a && i < b)) continue;
    reading(correctedWord(record, i, word));
    for (const r of [...(word.v ?? []), ...(word.a ?? [])]) reading(r);
  }
  return unique(keys);
}

interface Entry {
  ri: number;
  text: Text;
  span: Span;
}

const same = (a: Key, b: Key | undefined) =>
  !!b && compareKeys(a, b, compareLabels) === 0;

export const passage: Op<PassageArgs> = async (call, args, w, k) => {
  const refs = args.refs.map(parseRef);
  for (const ref of refs) if (!ref.scheme) readerChapters(ref);
  const {start, end: fixed, from, limit} = windowOf(w, k, refs.length);
  const reader = new Reader(call);
  const planned = await plan(call, reader, refs, from, limit);
  const {passages, missing} = await resolve(
    call,
    args,
    planned,
    k !== undefined,
  );
  const unitRows = await units(call, passages, args);
  const order: Entry[] = passages.flatMap((p, i) =>
    [...p.texts.values()].flatMap(text =>
      text.spans.map(span => ({ri: from + i, text, span})),
    ),
  );
  const keyOf = (e: Entry, at = e.span.offset): Key => [
    e.ri,
    e.text.source.no,
    e.span.chapter,
    at,
  ];
  // What an item introduces depends on its own source and reference only, so
  // neither another source's availability nor where a call resumes changes
  // it: a citation, header and unit entry come with the first record of each
  // reference in each text.
  const firsts = new Map<string, Key>();
  for (const e of order)
    for (const name of [
      `s:${e.ri}:${e.text.source.no}`,
      `t:${e.ri}:${e.text.source.no}`,
      ...e.span.units.map(u => `u:${e.ri}:${e.text.source.no}:${u}`),
    ])
      if (!firsts.has(name)) firsts.set(name, keyOf(e));
  if (k) resumable(order, k);
  const end = from + passages.length;
  const windowEnd = fixed ?? end;
  const ctx = {call, args, reader, order, keyOf, firsts, unitRows, k};
  return {
    start(draft, first) {
      const list_ = list(draft, 'passages');
      if (!first) return;
      passages.forEach((p, i) => {
        const obj = passageObj(draft, list_, from + i, p.ref.text);
        if (p.map) draft.put(obj, 'map', json(p.map));
        if (p.unmapped) draft.put(obj, 'unmapped', json(p.unmapped));
        if (p.none) {
          putRules(draft, p.none);
          draft.put(obj, 'none', json(p.none));
        }
      });
      absence(draft, missing, []);
    },
    items: records(ctx),
    following: windowEnd < refs.length ? windowEnd : undefined,
    at: [start, windowEnd],
    leads: args.context === 'none',
    // Bounds stopped this call before the window's end: its next reference follows within it.
    rest: end < windowEnd ? [end, 0, '', 0] : undefined,
  };
};

/**
 * The window of a call: a new one from a reference index, or one already
 * begun, `[start, end]`, that keeps its references; the call starts at its
 * key's reference and plans within the per-call bounds up to the window's end.
 */
function windowOf(w: unknown, k: Key | undefined, count: number) {
  checkKey(k, [true, true, false, true]);
  const {start, end} = bounds(w, count);
  // A begun window resumes at its key's reference, bounded like any call.
  const from = k ? (k[0] as number) : start;
  const limit = end ?? count;
  if ((end !== undefined && !k) || from < start || from >= limit)
    throw invalid('cursor: malformed');
  return {start, end, from, limit};
}

/** The window start and, for a begun window, its end. */
function bounds(w: unknown, count: number) {
  if (!Array.isArray(w)) {
    const start = page(w);
    if (start >= count) throw invalid('cursor: malformed');
    return {start, end: undefined};
  }
  const [start, end] = w as unknown[];
  if (
    w.length !== 2 ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    (start as number) < 0 ||
    (start as number) >= (end as number) ||
    (end as number) > count
  )
    throw invalid('cursor: malformed');
  return {start: start as number, end: end as number};
}

/** A resume point inside a present source must lie in one of its logical ranges. */
function resumable(order: Entry[], k: Key) {
  const [ri, no, chapter, offset] = k as [number, number, string, number];
  const mine = order.filter(e => e.ri === ri && e.text.source.no === no);
  if (
    mine.length &&
    !mine.some(
      e =>
        e.span.chapter === chapter &&
        e.span.offset <= offset &&
        offset < e.span.offset + e.span.length,
    )
  )
    throw changed('resume point');
}

function passageObj(draft: Draft, passages: Arr, ri: number, ref: string): Obj {
  return draft.container(`p:${ri}`, () => {
    const obj = new Obj();
    draft.put(obj, 'ref', json(ref));
    draft.push(passages, obj);
    return obj;
  });
}

interface Ctx {
  call: Call;
  args: PassageArgs;
  reader: Reader;
  order: Entry[];
  keyOf: (e: Entry, at?: number) => Key;
  firsts: Map<string, Key>;
  unitRows: Map<string, string>;
  k: Key | undefined;
}

async function* records(ctx: Ctx): AsyncGenerator<Item> {
  const {order, keyOf, k} = ctx;
  let first = true;
  for (const [index, e] of order.entries()) {
    const stop = e.span.offset + e.span.length;
    let at = e.span.offset;
    let resumed = false;
    if (k) {
      if (compareKeys(keyOf(e, stop), k, compareLabels) <= 0) continue;
      if (compareKeys(keyOf(e), k, compareLabels) < 0) {
        at = k[3] as number;
        resumed = true;
      }
    }
    const upcoming = order.slice(index + 1).map(x => x.span);
    while (at < stop) {
      let line: Line | null = null;
      const key = keyOf(e, at);
      const shown = {viewed: false, keys: [] as string[]};
      yield {
        key,
        load: async () => {
          line = await ctx.reader.record(e.span, at, upcoming, first, resumed);
          return line && present(ctx, e.text, line, shown);
        },
        place: (draft, node, intro) =>
          place(ctx, draft, e, key, node, intro, shown),
      };
      if (!line) return;
      at = (line as Line).end;
      first = false;
      resumed = false;
    }
  }
}

function present(
  ctx: Ctx,
  text: Text,
  line: Line,
  shown: {viewed: boolean; keys: string[]},
): string {
  const {record} = line;
  const verse = record.k === undefined;
  const requested = verse && text.requested.has(String(record.r));
  if (requested && ctx.args.keys)
    shown.keys = verseKeys(
      record,
      text.requested.get(String(record.r))!,
      ctx.args.ns,
    );
  const detail = ctx.args.detail ?? 'standard';
  if (!verse || detail === 'full') return line.text;
  const wording = detail === 'text' || !requested;
  if (wording) shown.viewed = true;
  return shortView(record, wording);
}

function place(
  ctx: Ctx,
  draft: Draft,
  e: Entry,
  key: Key,
  node: Node,
  intro: boolean,
  shown: {viewed: boolean; keys: string[]},
) {
  const {source} = e.text;
  const p = passageObj(
    draft,
    list(draft, 'passages'),
    e.ri,
    ctx.args.refs[e.ri],
  );
  const texts = draft.container(`ts:${e.ri}`, () => {
    const arr = new Arr();
    draft.put(p, 'texts', arr);
    return arr;
  });
  const t = draft.container(`t:${e.ri}:${source.no}`, () => {
    const obj = new Obj();
    draft.put(obj, 'src', json(source.id));
    draft.push(texts, obj);
    return obj;
  });
  if (intro) {
    if (same(key, ctx.firsts.get(`s:${e.ri}:${source.no}`)))
      putSource(draft, source);
    if (same(key, ctx.firsts.get(`t:${e.ri}:${source.no}`))) {
      draft.introduce(t, 'req', json(e.text.req));
      if (e.text.gaps.length) draft.introduce(t, 'gaps', json(e.text.gaps));
      if (e.text.part.length) draft.introduce(t, 'part', json(e.text.part));
    }
    for (const unit of e.span.units)
      if (
        same(key, ctx.firsts.get(`u:${e.ri}:${source.no}:${unit}`)) &&
        ctx.unitRows.has(unit)
      )
        draft.introduce(
          () => draft.field('units', () => new Obj()),
          unit,
          new Leaf(ctx.unitRows.get(unit)!),
        );
  }
  if (node !== SKIP) {
    const records = draft.container(`r:${e.ri}:${source.no}`, () => {
      const arr = new Arr();
      draft.put(t, 'records', arr);
      return arr;
    });
    draft.push(records, node);
  }
  if (shown.viewed)
    draft.put(
      draft.root,
      'view',
      json(ctx.args.detail === 'text' ? 'all' : 'context'),
    );
  if (shown.keys.length)
    addKeys(ctx, draft, t, `${e.ri}:${source.no}`, shown.keys);
}

function addKeys(ctx: Ctx, draft: Draft, t: Obj, name: string, keys: string[]) {
  const {MAX_KEYS, KEY_BATCH_BYTES} = ctx.call.bounds;
  const all = draft.container(`ks:${name}`, () => {
    const arr = new Arr();
    draft.put(t, 'keys', arr);
    return arr;
  });
  const batches: string[][] = [];
  for (const key of keys) {
    if (draft.has(`key:${key}`)) continue;
    draft.container(`key:${key}`, () => new Arr());
    if (draft.parts) {
      // Delivered in parts: this record's batches, each one introduced value.
      const batch = batches.at(-1);
      if (
        !batch ||
        batch.length >= MAX_KEYS ||
        utf8(JSON.stringify([...batch, key])) > KEY_BATCH_BYTES
      )
        batches.push([key]);
      else batch.push(key);
      continue;
    }
    const leaf = json(key);
    let batch = all.items.at(-1) as Arr | undefined;
    if (
      !batch ||
      batch.items.length >= MAX_KEYS ||
      batch.size + leaf.size + 1 > KEY_BATCH_BYTES
    ) {
      batch = new Arr();
      draft.push(all, batch);
    }
    draft.push(batch, leaf);
  }
  for (const batch of batches) draft.introducePush(all, json(batch));
}
