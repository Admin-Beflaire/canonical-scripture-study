/**
 * `links` (Study MCP §2.7): the passage-reference index by chapter key (L6,
 * L6p), windows of directory pages, and the related relation or article records.
 */
import {
  articleKey,
  compareLabels,
  comparePart,
  relationKey,
} from '@css/contracts/src/data/index.ts';
import {invalid, type Call} from '../context.ts';
import {idFilter, lookups, type Row} from '../db.ts';
import {
  Obj,
  compareKeys,
  json,
  SKIP,
  type Draft,
  type Key,
  type Node,
  type Window,
} from '../envelope.ts';
import {Reader} from '../evidence.ts';
import {
  checkSize,
  nativeChapters,
  parseRef,
  readerChapters,
  readerVerses,
  within,
  type Ref,
} from '../refs.ts';
import {
  absence,
  addressed,
  checkKey,
  list,
  putSource,
  sourceOf,
  type Addressed,
  type Op,
  type Source,
} from './common.ts';

type Kind = 'relation' | 'support' | 'aid';
export interface LinksArgs {
  ref: string;
  kinds?: Kind[];
  sources?: string[];
}

/** What a links window covers: one reference as `links` gives it, or several for a study step. */
export interface LinkSet {
  refs: readonly string[];
  kinds?: readonly Kind[];
  sources?: readonly string[];
  /**
   * Only relations that start from the references, of a source whose records
   * are stored by their first side. Found by their place in the file, which
   * spares a read for each of the others.
   */
  starting?: true;
  /** The form in which a record is given, when not as stored. */
  show?: Addressed['show'];
}

/** A verse span within one chapter key; an absent end is open. */
type VerseSpan = [from?: string, to?: string];

const verseOf = (label: string) => label.split('.')[2];
const bookOf = (chapter: string) =>
  chapter.slice(chapter.indexOf(':') + 1).split('.')[0];
const chapterOf = (label: string) => label.split('.').slice(0, 2).join('.');

function spanIn(ref: Ref, chapter: string): VerseSpan {
  if (ref.chapterOnly) return [];
  return [
    chapterOf(ref.from) === chapter ? verseOf(ref.from) : undefined,
    chapterOf(ref.to) === chapter ? verseOf(ref.to) : undefined,
  ];
}

const overlaps = ([from, to]: VerseSpan, low: string, high: string) =>
  (from === undefined || comparePart(high, from) >= 0) &&
  (to === undefined || comparePart(low, to) <= 0);

/**
 * The verse bound of a native reference without a map section, which links
 * reads without text: a range within one chapter counts its numeric verses;
 * one chapter is accepted as a chapter; a range across chapters, whose verses
 * cannot be counted, is refused.
 */
function maplessBound(
  ref: Ref,
  chapters: string[],
  bounds: {MAX_CHAPTERS: number; MAX_VERSES: number},
) {
  if (chapters.length > 1)
    throw invalid(
      `${JSON.stringify(ref.text)}: ${ref.scheme} has no map, so the verses of a range across chapters cannot be bounded; give one chapter at a time`,
    );
  const [from, to] = [verseOf(ref.from), verseOf(ref.to)].map(v =>
    v === undefined ? NaN : parseInt(v, 10),
  );
  if (!ref.chapterOnly && Number.isFinite(from) && Number.isFinite(to))
    checkSize(ref, 1, to - from + 1, bounds);
}

/** The chapter keys of the request with their verse spans, as indexing keyed the records. */
async function chapterKeys(
  call: Call,
  reader: Reader,
  ref: Ref,
  keys: Map<string, VerseSpan[]>,
) {
  const add = (key: string, span: VerseSpan) => {
    if (!keys.has(key)) keys.set(key, []);
    keys.get(key)!.push(span);
  };
  if (!ref.scheme) {
    const chapters = readerChapters(ref);
    checkSize(ref, chapters.length, readerVerses(ref).length, call.bounds);
    for (const [chapter] of chapters) add(chapter, spanIn(ref, chapter));
    return;
  }
  const section = await reader.section(ref.scheme, ref.book);
  const natives = section?.natives(ref).map(r => r.native) ?? [];
  const chapters = nativeChapters(ref, natives, !!section, call.bounds);
  if (!section) maplessBound(ref, chapters, call.bounds);
  for (const [ch, from, to] of section?.intervals(ref) ?? [])
    add(ch, [from, to]);
  for (const chapter of chapters)
    add(`${ref.scheme}:${chapter}`, spanIn(ref, chapter));
}

interface Page {
  source: Source;
  row: Row;
  position: number;
  chapter: string;
  pg: number;
}
const boundary = (p: Page): Key => [p.source.no, p.position, p.pg];

type IndexEntry = [string, string, string, number, number];

/**
 * Page 0 of each source and chapter key, then its further pages whose verse
 * span overlaps the request, in window order; and the sources with an
 * overlapping page-0 entry.
 */
function pageList(
  rows: Row[][],
  keys: [string, VerseSpan[]][],
  kinds: readonly Kind[],
): {pages: Page[]; holding: Set<string>} {
  const pages: Page[] = [];
  const holding = new Set<string>();
  rows.forEach((chapterRows, position) => {
    const [chapter, spans] = keys[position];
    const hit = (low: string, high: string) =>
      spans.some(span => overlaps(span, low, high));
    for (const row of chapterRows) {
      const source = sourceOf(row);
      if (!kinds.includes(source.kind as Kind)) continue;
      pages.push({source, row, position, chapter, pg: 0});
      const entries = JSON.parse(String(row.v)) as IndexEntry[];
      if (entries.some(([low, high]) => hit(low, high))) holding.add(source.id);
      const dir =
        row.dir === null
          ? []
          : (JSON.parse(String(row.dir)) as [string, string][]);
      dir.forEach(([low, high], pg) => {
        if (pg === 0 || !hit(low, high)) return;
        pages.push({source, row, position, chapter, pg});
      });
    }
  });
  pages.sort((a, b) => compareKeys(boundary(a), boundary(b)));
  return {pages, holding};
}

/** The window's pages from `start`: up to MAX_DIR_PAGES further pages. */
function windowPages(pages: Page[], start: Key | undefined, max: number) {
  const from = start
    ? pages.findIndex(p => compareKeys(boundary(p), start) >= 0)
    : 0;
  const result: Page[] = [];
  let further = 0;
  let i = from < 0 ? pages.length : from;
  for (; i < pages.length; i++) {
    if (pages[i].pg > 0 && ++further > max) break;
    result.push(pages[i]);
  }
  return {result, following: i < pages.length ? boundary(pages[i]) : undefined};
}

function checkBoundary(w: unknown): Key | undefined {
  if (w === undefined) return undefined;
  if (
    !Array.isArray(w) ||
    w.length !== 3 ||
    !w.every(x => Number.isSafeInteger(x) && x >= 0)
  )
    throw invalid('cursor: malformed');
  return w as Key;
}

export const links: Op<LinksArgs> = async (call, args, w, k) => {
  const {ref, ...set} = args;
  const {window, holding, first} = await linkWindow(
    call,
    {...set, refs: [ref]},
    w,
    k,
  );
  return {
    ...window,
    start(draft, whole) {
      draft.put(draft.root, 'ref', json(ref));
      window.start(draft, whole);
      if (whole && first && !holding.size)
        draft.put(draft.root, 'missing', json([[ref, 'none']]));
    },
  };
};

/** The links window of a study step, without the fields of the tool `links`. */
export const linksOf: Op<LinkSet> = async (call, set, w, k) =>
  (await linkWindow(call, set, w, k)).window;

async function linkWindow(
  call: Call,
  args: LinkSet,
  w: unknown,
  k: Key | undefined,
) {
  const refs = args.refs.map(parseRef);
  checkKey(k, [true, true, true, true]);
  let start = checkBoundary(w);
  const reader = new Reader(call);
  const found = new Map<string, VerseSpan[]>();
  for (const ref of refs) await chapterKeys(call, reader, ref, found);
  const keys = [...found];
  const ids = idFilter(args.sources);
  const rows = await lookups(
    call,
    'saids',
    keys.map(([chapter]) => ['L6', [ids, chapter]]),
  );
  const kinds = args.kinds ?? ['relation', 'support', 'aid'];
  const {pages, holding} = pageList(rows, keys, kinds);
  let win = windowPages(pages, start, call.bounds.MAX_DIR_PAGES);
  const last = win.result.at(-1);
  if (k && (!last || compareKeys(boundary(last), k.slice(0, 3)) < 0)) {
    // A source made available since filled the rebuilt window before k: continue from k's page.
    start = k.slice(0, 3);
    win = windowPages(pages, start, call.bounds.MAX_DIR_PAGES);
  }
  const further = await furtherPages(call, ids, win.result);
  const entries = entriesOf(win.result, further, keys, refs, args);
  addHolding(holding, pages, win.result, further, keys);
  const window: Window = {
    start(draft, first) {
      list(draft, 'links');
      if (first && !start)
        absence(
          draft,
          [],
          (args.sources ?? []).filter(id => !holding.has(id)),
        );
    },
    items: addressed(reader, entries, k),
    following: win.following,
    leads: pages.some(p => p.source.kind === 'relation'),
  };
  return {window, holding, first: !start};
}

/**
 * Add the sources whose further pages may hold overlapping evidence: a page
 * read in this window with an overlapping entry, or a candidate page not read
 * in it, whose directory span only bounds it. A source left out has no
 * overlapping evidence, which establishes its absence.
 */
function addHolding(
  holding: Set<string>,
  pages: Page[],
  read: Page[],
  further: Map<string, Row>,
  keys: [string, VerseSpan[]][],
) {
  const fetched = new Set(read);
  for (const p of pages) {
    if (p.pg === 0 || holding.has(p.source.id)) continue;
    if (!fetched.has(p)) {
      holding.add(p.source.id);
      continue;
    }
    const row = further.get(`${p.source.id}\u0000${p.chapter}\u0000${p.pg}`);
    const entries = row ? (JSON.parse(String(row.v)) as IndexEntry[]) : [];
    if (
      entries.some(([low, high]) =>
        keys[p.position][1].some(span => overlaps(span, low, high)),
      )
    )
      holding.add(p.source.id);
  }
}

/** Read the window's further pages with L6p, one statement per source and chapter key. */
async function furtherPages(call: Call, ids: string | null, pages: Page[]) {
  const groups = new Map<string, Page[]>();
  for (const p of pages)
    if (p.pg > 0) {
      const name = `${p.source.id}\u0000${p.chapter}`;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(p);
    }
  const list_ = [...groups.values()];
  const rows = await lookups(
    call,
    'saids',
    list_.map(group => [
      'L6p',
      [
        ids,
        group[0].chapter,
        JSON.stringify(group.map(p => p.pg)),
        group[0].source.id,
      ],
    ]),
  );
  const result = new Map<string, Row>();
  for (const pageRows of rows)
    for (const row of pageRows)
      result.set(
        `${String(row.id)}\u0000${String(row.ch)}\u0000${Number(row.pg)}`,
        row,
      );
  return result;
}

/**
 * The entries of a page whose records start from its chapter. These stand side
 * by side in the file of their book, while those that only lead to the chapter
 * are scattered: so the longest unbroken run.
 */
export function longestRun(
  entries: readonly IndexEntry[],
  book: string,
): Set<number> {
  const stored = entries
    .map(([, , part, offset, length], i) => ({i, part, offset, length}))
    .filter(({part}) => part === book)
    .sort((a, b) => a.offset - b.offset);
  let longest: number[] = [];
  let run: number[] = [];
  stored.forEach(({i, offset}, at) => {
    const before = stored[at - 1];
    // A record that leads to its own chapter has an entry for each side.
    const next = before && before.offset + before.length === offset;
    if (before && !next && before.offset !== offset) run = [];
    run.push(i);
    if (run.length > longest.length) longest = run;
  });
  return new Set(longest);
}

function entriesOf(
  pages: Page[],
  further: Map<string, Row>,
  keys: [string, VerseSpan[]][],
  refs: readonly Ref[],
  {show, starting}: Pick<LinkSet, 'show' | 'starting'>,
): Addressed[] {
  // Only the tool `links` asks for one native reference and reports its match.
  const ref = refs.length === 1 && !show && refs[0].scheme ? refs[0] : null;
  const window: Addressed[] = [];
  const introduced = new Set<number>();
  for (const p of pages) {
    const row = p.pg
      ? further.get(`${p.source.id}\u0000${p.chapter}\u0000${p.pg}`)
      : p.row;
    if (!row) continue;
    const entries = JSON.parse(String(row.v)) as IndexEntry[];
    const own = starting && longestRun(entries, bookOf(p.chapter));
    entries.forEach(([low, high, part, offset, length], i) => {
      if (own && !own.has(i)) return;
      if (!keys[p.position][1].some(span => overlaps(span, low, high))) return;
      const intro = !introduced.has(p.source.no);
      introduced.add(p.source.no);
      const at = [`${p.chapter}.${low}`, `${p.chapter}.${high}`];
      let exact: boolean | undefined;
      window.push({
        key: [p.source.no, p.position, p.pg, i],
        range: {
          key: (p.source.kind === 'relation' ? relationKey : articleKey)(
            p.source.id,
            part,
          ),
          offset,
          length,
        },
        read: record => {
          if (ref) exact = isExact(record, p.source, ref);
        },
        show,
        place: (draft: Draft, node: Node, introduce: boolean) => {
          if (introduce && intro) putSource(draft, p.source);
          if (node === SKIP) return;
          const link = new Obj();
          draft.put(link, 'src', json(p.source.id));
          draft.put(link, 'at', json(at));
          if (exact !== undefined) draft.put(link, 'exact', json(exact));
          draft.put(link, 'rec', node);
          draft.push(list(draft, 'links'), link);
        },
      });
    });
  }
  return window;
}

interface Reference {
  n?: string | [string, string];
}

/** Whether one of the record's indexed references, in its own scheme, lies within the requested native verses. */
function isExact(
  record: Record<string, unknown>,
  source: Source,
  ref: Ref,
): boolean {
  const refs = (
    source.kind === 'relation'
      ? [record.a, record.b]
      : ((record.p ?? []) as unknown[])
  ) as Reference[];
  return refs.some(({n}) => {
    if (!n) return false;
    const [a, b] = typeof n === 'string' ? [n, n] : n;
    const qualified = (label: string): [string, string] => {
      const colon = label.indexOf(':');
      return colon < 0
        ? [source.scheme, label]
        : [label.slice(0, colon), label.slice(colon + 1)];
    };
    const [scheme, low] = qualified(a);
    const [, high] = qualified(b);
    if (scheme !== ref.scheme) return false;
    try {
      return (
        within(ref, low) ||
        within(ref, high) ||
        (compareLabels(low, ref.from) <= 0 && compareLabels(high, ref.to) >= 0)
      );
    } catch {
      return false;
    }
  });
}
