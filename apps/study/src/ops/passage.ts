/**
 * `passage` (Study MCP §2.5): one window of references, L2/L3 with map
 * sections, L4 units, and the records of the range plan in total order.
 */
import {
  compareLabels,
  entryKey,
  type MapLine,
} from '@css/contracts/src/data/index.ts';
import {changed, invalid, type Call} from '../context.ts';
import {idFilter, lookups, type Lookup, type Row} from '../db.ts';
import {
  Arr,
  Obj,
  compareKeys,
  json,
  Leaf,
  type Draft,
  type Item,
  type Key,
  type Node,
} from '../envelope.ts';
import {Reader, type Line} from '../evidence.ts';
import {
  mapLines,
  parseRef,
  readerChapters,
  readerVerses,
  resolveNative,
  runs,
  type Ref,
} from '../refs.ts';
import {absence, checkKey, list, page, putSource, type Op} from './common.ts';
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
}

interface Planned {
  ref: Ref;
  chapters: string[];
  lines: MapLine[] | null;
  natives: string[];
  resolved: Map<string, {r: string | null}[]>;
}

const chapterOf = (label: string) => label.split('.').slice(0, 2).join('.');

/** The references of the window from `start` within the chapter, verse and read bounds. */
async function plan(call: Call, reader: Reader, refs: Ref[], start: number) {
  const {MAX_CHAPTERS, MAX_VERSES, MAX_READ_BYTES} = call.bounds;
  const planned: Planned[] = [];
  let chapters = 0;
  let verses = 0;
  for (let i = start; i < refs.length; i++) {
    const ref = refs[i];
    let p: Planned;
    if (!ref.scheme) {
      const list = readerChapters(ref);
      p = {
        ref,
        chapters: list.map(([c]) => c),
        lines: null,
        natives: readerVerses(ref),
        resolved: new Map(),
      };
    } else {
      const bytes = await reader.section(
        `schemes/${ref.scheme}/${ref.book}.ndjson`,
      );
      if (i > start && call.stats.bytes > MAX_READ_BYTES) break;
      const lines = bytes ? mapLines(bytes) : null;
      const resolved = lines ? resolveNative(lines, ref) : [];
      const natives = resolved.map(r => r.native);
      p = {
        ref,
        chapters: [
          ...new Set([
            chapterOf(ref.from),
            ...natives.map(chapterOf),
            chapterOf(ref.to),
          ]),
        ].sort(compareLabels),
        lines,
        natives,
        resolved: new Map(resolved.map(r => [r.native, r.lines])),
      };
    }
    const count = Math.max(p.natives.length, 1);
    if (p.chapters.length > MAX_CHAPTERS || count > MAX_VERSES) {
      if (i === start)
        throw invalid(
          `${JSON.stringify(ref.text)}: at most ${MAX_CHAPTERS} chapters and ${MAX_VERSES} verses per call`,
        );
      break;
    }
    if (
      chapters + p.chapters.length > MAX_CHAPTERS ||
      verses + count > MAX_VERSES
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
  return {passage, readers};
}

/** Resolve the window's references into passages: texts, gaps, map and absence. */
async function resolve(call: Call, args: PassageArgs, planned: Planned[]) {
  const ids = idFilter(args.sources);
  const context = (args.context ?? 'block') === 'block';
  const {l2, l3} = await firstLookups(call, ids, planned);
  const missing: [string, string][] = [];
  const pending: [Passage, string[]][] = [];
  const passages = planned.map(p => {
    if (!p.ref.scheme) {
      if (!p.natives.length) missing.push([p.ref.text, 'not_reader']);
      return readerPassage(p, l2, context);
    }
    const {passage, readers} = nativePassage(p, l3.get(p.ref.scheme)!, context);
    if (readers.length) pending.push([passage, readers]);
    return passage;
  });
  await viaMap(call, ids, pending, context);
  for (const passage of passages) {
    if (!passage.texts.size && !missing.some(m => m[0] === passage.ref.text))
      missing.push([passage.ref.text, 'none']);
    const present = new Set([...passage.texts.values()].map(t => t.source.id));
    const none = (args.sources ?? []).filter(id => !present.has(id));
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

async function units(call: Call, passages: Passage[], context: boolean) {
  const keys = unique(
    passages.flatMap(p =>
      [...p.texts.values()].flatMap(t =>
        t.req.flatMap(r => (r[2] ? [r[2]] : [])),
      ),
    ),
  );
  if (!context || !keys.length) return new Map<string, string>();
  const [rows] = await lookups(call, 'text', [['L4', [JSON.stringify(keys)]]]);
  return new Map(rows.map((row: Row) => [String(row.unit), unitEntry(row)]));
}

function unitEntry(row: Row): string {
  const fields = [`"name":${JSON.stringify(row.name)}`, `"r":${String(row.r)}`];
  if (row.sub !== null) fields.push(`"sub":${String(row.sub)}`);
  if (row.links !== null) fields.push(`"links":${String(row.links)}`);
  fields.push(`"by":${JSON.stringify(row.by)}`);
  return `{${fields.join(',')}}`;
}

/** The text view: every field but the word analysis (Study MCP §2.5). */
function textView(record: Record<string, unknown>): string {
  if (Array.isArray(record.w))
    record.w = (record.w as Record<string, unknown>[]).map(word => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const {lem, l, m, g, a, ...rest} = word;
      if (Array.isArray(rest.v))
        rest.v = (rest.v as Record<string, unknown>[]).map(
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          ({lem: _lem, l: _l, m: _m, ...reading}) => reading,
        );
      return rest;
    });
  return JSON.stringify(record);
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
      if (!ns || ns.includes(key.slice(0, key.indexOf(':')))) keys.push(key);
    } catch {
      // A value outside a registered namespace is not a key.
    }
  };
  const reading = (r: Reading) => {
    for (const id of r.l ?? []) add(id);
    add(r.m);
    if (r.lem) add(`lemma:${r.lem}`);
  };
  for (const [i, word] of ((record.w ?? []) as Word[]).entries()) {
    if (spans && !spans.some(([a, b]) => i >= a && i < b)) continue;
    reading(word);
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
  const start = page(w);
  if (start >= refs.length) throw invalid('cursor: malformed');
  checkKey(k, [true, true, false, true]);
  const reader = new Reader(call);
  const planned = await plan(call, reader, refs, start);
  const {passages, missing} = await resolve(call, args, planned);
  const unitRows = await units(
    call,
    passages,
    (args.context ?? 'block') === 'block',
  );
  const order: Entry[] = passages.flatMap((p, i) =>
    [...p.texts.values()].flatMap(text =>
      text.spans.map(span => ({ri: start + i, text, span})),
    ),
  );
  const keyOf = (e: Entry, at = e.span.offset): Key => [
    e.ri,
    e.text.source.no,
    e.span.chapter,
    at,
  ];
  const firsts = new Map<string, Key>();
  for (const e of order)
    for (const name of [
      `s:${e.text.source.no}`,
      `t:${e.ri}:${e.text.source.no}`,
      ...e.span.units.map(u => `u:${u}`),
    ])
      if (!firsts.has(name)) firsts.set(name, keyOf(e));
  if (k) resumable(order, k);
  const end = start + planned.length;
  const ctx = {call, args, reader, order, keyOf, firsts, unitRows, k};
  return {
    start(draft, first) {
      const list_ = list(draft, 'passages');
      if (!first) return;
      passages.forEach((p, i) => {
        const obj = passageObj(draft, list_, start + i, p.ref.text);
        if (p.map) draft.put(obj, 'map', json(p.map));
        if (p.unmapped) draft.put(obj, 'unmapped', json(p.unmapped));
        if (p.none) draft.put(obj, 'none', json(p.none));
      });
      absence(draft, missing, []);
    },
    items: records(ctx),
    following: end < refs.length ? end : undefined,
  };
};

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
  if (!verse || detail === 'full' || (detail === 'standard' && requested))
    return line.text;
  shown.viewed = true;
  return textView(record);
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
    if (same(key, ctx.firsts.get(`s:${source.no}`))) putSource(draft, source);
    if (same(key, ctx.firsts.get(`t:${e.ri}:${source.no}`))) {
      draft.put(t, 'req', json(e.text.req));
      if (e.text.gaps.length) draft.put(t, 'gaps', json(e.text.gaps));
      if (e.text.part.length) draft.put(t, 'part', json(e.text.part));
    }
    for (const unit of e.span.units)
      if (same(key, ctx.firsts.get(`u:${unit}`)) && ctx.unitRows.has(unit))
        draft.put(
          draft.field('units', () => new Obj()),
          unit,
          new Leaf(ctx.unitRows.get(unit)!),
        );
  }
  const records = draft.container(`r:${e.ri}:${source.no}`, () => {
    const arr = new Arr();
    draft.put(t, 'records', arr);
    return arr;
  });
  draft.push(records, node);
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
  for (const key of keys) {
    if (draft.has(`key:${key}`)) continue;
    draft.container(`key:${key}`, () => new Arr());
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
}
