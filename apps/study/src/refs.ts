/**
 * Host references (Study MCP §2.4): the label grammar of Source Records §2.2,
 * reader references against the NRSVA verse list, native references in a scheme.
 */
import {
  BOOKS,
  compareLabels,
  comparePart,
  createIntervalResolver,
  createNativeResolver,
  isBook,
  type Interval,
  type MapLine,
  type Resolved,
  type VerseList,
} from '@css/contracts/src/data/index.ts';
import nrsva from '@css/contracts/src/data/nrsva.json' with {type: 'json'};
import {invalid} from './context.ts';

export const NRSVA: VerseList = (nrsva as unknown as {books: VerseList}).books;

export const SCHEME = /^[a-z][a-z0-9-]{1,39}$/;
const PART = '[0-9A-Za-z]{1,8}';
const GRAMMAR = new RegExp(
  `^(?:([a-z][a-z0-9-]{1,39}):)?([0-9A-Za-z]+)\\.(${PART})(?:\\.(${PART})(?:-(?:(${PART})\\.)?(${PART}))?)?$`,
);
const FORM =
  'a reference is [scheme:]book.chapter[.verse[-[chapter.]verse]], for example John.3.16, Rom.3.21-26, Gen.1.1-2.3, Ps.23 or heb-mt:Ps.51.3';

export interface Ref {
  text: string;
  /** Null for a reader (NRSVA) reference. */
  scheme: string | null;
  book: string;
  /** First and last label: verse labels, or chapter labels for a chapter reference. */
  from: string;
  to: string;
  chapterOnly: boolean;
}

/** Parse one reference; an unknown book lists the book identifiers. */
export function parseRef(text: string): Ref {
  const match = text.match(GRAMMAR);
  if (!match) throw invalid(`${JSON.stringify(text)}: ${FORM}`);
  const [, scheme, book, chapter, verse, endChapter, endVerse] = match;
  if (!isBook(book))
    throw invalid(
      `${JSON.stringify(text)}: unknown book ${book}; books are ${BOOKS.join(' ')}`,
    );
  const from = verse ? `${book}.${chapter}.${verse}` : `${book}.${chapter}`;
  const to = endVerse ? `${book}.${endChapter ?? chapter}.${endVerse}` : from;
  if (compareLabels(from, to) > 0)
    throw invalid(`${JSON.stringify(text)}: the range ends before it starts`);
  return {
    text,
    scheme: scheme && scheme !== 'nrsva' ? scheme : null,
    book,
    from,
    to,
    chapterOnly: !verse,
  };
}

const chapterPart = (label: string) => label.split('.')[1];

/** Whether a verse label lies between the reference's ends by the contracts' label comparison. */
export function within(ref: Ref, label: string): boolean {
  const [book, chapter] = label.split('.');
  if (book !== ref.book) return false;
  if (ref.chapterOnly)
    return (
      comparePart(chapterPart(ref.from), chapter) <= 0 &&
      comparePart(chapter, chapterPart(ref.to)) <= 0
    );
  return (
    compareLabels(ref.from, label) <= 0 && compareLabels(label, ref.to) <= 0
  );
}

/** The reader chapters of a reader reference, in NRSVA order; a chapter outside the list is refused. */
export function readerChapters(
  ref: Ref,
): [chapter: string, verses: string[]][] {
  const chapters = NRSVA[ref.book] ?? [];
  const position = (label: string) =>
    chapters.findIndex(([c]) => c === chapterPart(label));
  const first = position(ref.from);
  const last = position(ref.to);
  if (first < 0 || last < 0)
    throw invalid(
      `${JSON.stringify(ref.text)}: not an NRSVA chapter; give a native reference as <scheme>:${ref.from}`,
    );
  return chapters
    .slice(first, last + 1)
    .map(([c, verses]) => [`${ref.book}.${c}`, verses]);
}

/** The NRSVA verse labels of a reader reference. */
export function readerVerses(ref: Ref): string[] {
  return readerChapters(ref).flatMap(([chapter, verses]) =>
    verses.map(v => `${chapter}.${v}`).filter(label => within(ref, label)),
  );
}

/** Every NRSVA verse label in list order. */
export const READER_ORDER = Object.entries(NRSVA).flatMap(([book, chapters]) =>
  chapters.flatMap(([c, verses]) => verses.map(v => `${book}.${c}.${v}`)),
);
const readerPosition = new Map(READER_ORDER.map((label, i) => [label, i]));

/** The NRSVA verse labels among these, in list order. */
export const inReaderOrder = (labels: Iterable<string>) =>
  [...labels]
    .filter(label => readerPosition.has(label))
    .sort((a, b) => readerPosition.get(a)! - readerPosition.get(b)!);

/** Group consecutive labels of one ordered list into `[from, to]` ranges. */
export function runs(labels: readonly string[], order: readonly string[]) {
  if (!labels.length) return [];
  const index =
    order === READER_ORDER
      ? readerPosition
      : new Map(order.map((label, i) => [label, i]));
  const result: [string, string][] = [];
  let previous = -2;
  for (const label of labels) {
    const i = index.get(label) ?? -10;
    const last = result.at(-1);
    if (last && i === previous + 1) last[1] = label;
    else result.push([label, label]);
    previous = i;
  }
  return result;
}

const NUMERIC = /^\d+$/;

/**
 * The chapter labels of a native reference: its end chapters, the chapters of
 * its map-resolved native verses, and every numeric chapter between numeric
 * ends. A range across chapters whose intervening labels cannot be known
 * (non-numeric ends and no map section) is refused rather than read in part.
 */
export function nativeChapters(
  ref: Ref,
  natives: readonly string[],
  mapped: boolean,
  bounds: {MAX_CHAPTERS: number; MAX_VERSES: number},
): string[] {
  const first = chapterPart(ref.from);
  const last = chapterPart(ref.to);
  const chapters = new Set([first, last, ...natives.map(chapterPart)]);
  if (NUMERIC.test(first) && NUMERIC.test(last)) {
    checkSize(ref, Number(last) - Number(first) + 1, 0, bounds);
    for (let c = Number(first) + 1; c < Number(last); c++)
      chapters.add(String(c));
  } else if (first !== last && !mapped)
    throw invalid(
      `${JSON.stringify(ref.text)}: the chapters between ${first} and ${last} are not known without a map of ${ref.scheme}; give each chapter`,
    );
  const labels = [...chapters].map(c => `${ref.book}.${c}`);
  checkSize(ref, labels.length, natives.length, bounds);
  return labels.sort(compareLabels);
}

/** Refuse a reference beyond the per-call chapter or verse bound. */
export function checkSize(
  ref: Ref,
  chapters: number,
  verses: number,
  bounds: {MAX_CHAPTERS: number; MAX_VERSES: number},
) {
  if (chapters > bounds.MAX_CHAPTERS || verses > bounds.MAX_VERSES)
    throw invalid(
      `${JSON.stringify(ref.text)}: at most ${bounds.MAX_CHAPTERS} chapters and ${bounds.MAX_VERSES} verses per call`,
    );
}

/** One book's section of a scheme map, with the map resolution indexing uses. */
export interface Section {
  lines: readonly MapLine[];
  natives(ref: Ref): Resolved[];
  /** Reference intervals as indexing keyed records; none when nothing is known. */
  intervals(ref: Ref): Interval[];
}

/**
 * Prepare a section once for all its references. Only the verse lists of its
 * own book and of the books its lines point to can take part.
 */
export function readSection(
  scheme: string,
  book: string,
  bytes: Uint8Array,
): Section {
  const lines = new TextDecoder()
    .decode(bytes)
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as MapLine);
  const books = new Set([
    book,
    ...lines.flatMap(({r}) => (r === null ? [] : [r.split('.')[0]])),
  ]);
  const verses = Object.fromEntries(
    Object.entries(NRSVA).filter(([name]) => books.has(name)),
  );
  const natives = createNativeResolver(lines, verses);
  const intervals = createIntervalResolver(new Map([[scheme, lines]]), verses);
  return {
    lines,
    natives: ref => natives(ref.from, ref.to),
    intervals(ref) {
      try {
        return intervals(
          ref.from === ref.to ? ref.from : [ref.from, ref.to],
          scheme,
        );
      } catch {
        return [];
      }
    },
  };
}
