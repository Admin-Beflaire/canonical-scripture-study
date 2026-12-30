/**
 * Josephus: one article per chapter or checked run of sections, in the
 * original, and the contents of each book with chapters. The English translation
 * only gives where chapters begin, and their titles. See spec.md.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  bounded,
  checkArticles,
  collapse,
  mapArticles,
  words,
} from '../../src/common/articles.ts';
import {groupObjects} from '../../src/checks/compare.ts';
import type {ArticleElement} from '../../src/common/articles.ts';
import {text} from '../../src/common/keys.ts';
import {elements, parseXml} from '../../src/readers/xml.ts';
import type {XmlNode} from '../../src/readers/xml.ts';

/** Perseus work number → the part of identifiers and the title. */
const WORKS = [
  ['tlg001', 'ant', 'Antiquities'],
  ['tlg002', 'life', 'Life'],
  ['tlg003', 'apion', 'Against Apion'],
  ['tlg004', 'war', 'Jewish War'],
] as const;
/**
 * Chapters whose English section number is not the Greek section they start at,
 * found by reading every chapter opening against the Greek.
 */
const CORRECTED: Record<string, Record<number, number>> = {
  'ant.8': {144: 150, 174: 176, 209: 212, 230: 236, 236: 246},
  'ant.17': {13: 339},
};
/** Works without chapters: section starts read against the Greek, at which they are cut. */
const CUTS: Record<string, readonly number[]> = {
  life: [1, 30, 80, 104, 141, 179, 212, 259, 294, 331, 394],
  'apion.1': [1, 38, 93, 161, 267],
  'apion.2': [1, 89, 145, 184, 209, 250],
};

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

/** An article with its book and all wording of that book's file. */
type BookElement = ArticleElement & {book: string; bookText: string};

interface Section {
  book?: string;
  n: number;
  node: XmlNode;
}

/** The numbered sections of a file, book by book; the books' summaries (`arg`) are left out. */
function sections(name: string, bytes: Uint8Array): Section[] {
  const body = descend(parseXml(text(bytes), name), 'text', 'body');
  const top = body && elements(body, 'div')[0];
  if (!top) throw spec('File outside the declared layout', name, 'body/div');
  const books = elements(top, 'div').filter(d => d.attrs.subtype === 'book');
  return (books.length ? books : [top]).flatMap(parent =>
    elements(parent, 'div')
      .filter(d => d.attrs.n !== 'arg')
      .map(node => {
        const book = books.length ? parent.attrs.n : undefined;
        if (node.attrs.subtype !== 'section' || !/^\d+$/.test(node.attrs.n))
          throw spec('Division outside the declared layout', name, `${book}`);
        return {book, n: Number(node.attrs.n), node};
      }),
  );
}

const descend = (node: XmlNode, ...tags: string[]): XmlNode | undefined =>
  tags.reduce<XmlNode | undefined>(
    (at, tag) => at && elements(at, tag)[0],
    node,
  );

/** The wording of a node: quotations and editorial deletions marked, notes left out. */
function wording(node: XmlNode | string): string {
  if (typeof node === 'string') return node;
  if (node.tag === 'note') return '';
  const inner = node.children.map(wording).join('');
  if (node.tag === 'q' || node.tag === 'quote') return `“${inner}”`;
  if (node.tag === 'del') return `[${inner}]`;
  return inner;
}

/** Every word of a section for the stage check, all but the translator's notes. */
function everyWord(node: XmlNode | string): string {
  if (typeof node === 'string') return node;
  if (node.tag === 'note') return ' ';
  const inner = node.children.map(everyWord).join('');
  return ['p', 'head', 'lb', 'milestone', 'pb', 'div'].includes(node.tag)
    ? ` ${inner} `
    : inner;
}

/**
 * All words of each book of a file, read apart from the sections: everything
 * but the notes, the book summaries (`arg`) and the books' own headings.
 */
function bookWords(name: string, bytes: Uint8Array): Map<string, string> {
  const body = descend(parseXml(text(bytes), name), 'text', 'body');
  const top = body && elements(body, 'div')[0];
  if (!top) throw spec('File outside the declared layout', name, 'body/div');
  const books = elements(top, 'div').filter(d => d.attrs.subtype === 'book');
  return new Map(
    (books.length ? books : [top]).map(book => [
      books.length ? book.attrs.n : '',
      book.children
        .filter(
          c =>
            typeof c === 'string' || !(c.tag === 'head' || c.attrs.n === 'arg'),
        )
        .map(everyWord)
        .join(' '),
    ]),
  );
}

/** A section's headings and paragraphs; text between them joins the block before it. */
function blocks(node: XmlNode): string[] {
  const out: string[] = [];
  let loose = '';
  const flush = () => {
    if (collapse(loose)) out.push(collapse(loose));
    loose = '';
  };
  for (const child of node.children) {
    if (typeof child === 'string') loose += child;
    else if (child.tag === 'p' || child.tag === 'head') {
      flush();
      const value = collapse(wording(child));
      if (value) out.push(child.tag === 'head' ? `# ${value}` : value);
    } else loose += wording(child);
  }
  flush();
  return out;
}

/** The headings in a section, at any depth. */
const headings = (node: XmlNode): XmlNode[] =>
  elements(node).flatMap(child =>
    child.tag === 'head' ? [child] : headings(child),
  );

/** The number on the chapter milestone in a section, if a chapter starts there. */
const chapterMark = (node: XmlNode): string | undefined =>
  node.attrs.unit === 'Whiston_chapter'
    ? (node.attrs.n ?? '')
    : elements(node)
        .map(chapterMark)
        .find(n => n !== undefined);

interface Unit {
  /** Where the unit starts among the English sections. */
  from: number;
  /** The Greek section it starts at. */
  start: number;
  chapter?: number;
}

/** The units of a book: Whiston's chapters, or the declared cuts of a work without them. */
function units(at: string, english: Section[]): Unit[] {
  const chapters = english.flatMap((section, from) => {
    const mark = chapterMark(section.node);
    return mark === undefined ? [] : [{from, n: section.n, mark}];
  });
  if (chapters.length) {
    /* Numbered by position, as some marks repeat or skip; a preface has none. */
    const first = chapters[0].mark === 'pr.' ? 0 : 1;
    return chapters.map(({from, n}, i) => ({
      from,
      start: CORRECTED[at]?.[n] ?? n,
      chapter: i + first || undefined,
    }));
  }
  const numbers = english.map(section => section.n);
  return (CUTS[at] ?? [numbers[0]]).map(start => ({
    from: numbers.indexOf(start),
    start,
  }));
}

/** A chapter's key with its sections, and its headings. */
interface Titled {
  place: string;
  heads: XmlNode[];
}

/** The contents of a book: the titles of its chapters. */
const contents = (
  [work, book]: string[],
  title: string,
  chapters: readonly Titled[],
): ArticleElement => ({
  object: `${work}-${book}`,
  at: `${work}.${book}`,
  id: `note:josephus/${work}.${book}`,
  h: `Josephus, ${title} ${book}, contents`,
  blocks: chapters.map(
    ({place, heads}) =>
      `${place}: ${heads.map(head => collapse(wording(head))).join(' ') || '(no title in the source)'}`,
  ),
  supplied: chapters
    .flatMap(({heads}) => heads)
    .map(everyWord)
    .join(' '),
  by: 'Perseus',
});

function read(inputs: ReadonlyMap<string, Uint8Array>): ArticleElement[] {
  const rows: ArticleElement[] = [];
  for (const [file, work, title] of WORKS) {
    const input = (language: string) => {
      const name = `${file}-${language}.xml`;
      const bytes = inputs.get(name);
      return bytes ? sections(name, bytes) : undefined;
    };
    const english = input('eng');
    const greek = input('grc');
    if (!english && !greek) continue;
    if (!english || !greek)
      throw spec('A work needs both languages', file, work);
    const original = `${file}-grc.xml`;
    const wholes = bookWords(original, inputs.get(original)!);
    for (const book of new Set(greek.map(section => section.book))) {
      const at = [work, book].filter(Boolean).join('.');
      const own = greek.filter(section => section.book === book);
      const translated = english.filter(section => section.book === book);
      const cut = units(at, translated);
      const numbers = own.map(section => section.n);
      const starts = cut.map(unit => numbers.indexOf(unit.start));
      if (
        starts[0] !== 0 ||
        cut[0].from !== 0 ||
        cut.some(
          (unit, i) =>
            i > 0 &&
            (starts[i] <= starts[i - 1] || unit.from <= cut[i - 1].from),
        )
      )
        throw spec('Chapters or cuts do not follow the Greek', at, work);
      const titled: Titled[] = [];
      const chapters: ArticleElement[] = [];
      cut.forEach(({from, start, chapter}, i) => {
        const range = own.slice(starts[i], starts[i + 1]);
        const chunks = translated.slice(from, cut[i + 1]?.from);
        const last = range[range.length - 1].n;
        const span = `${book ? `${book}.` : ''}${start}–${last}`;
        const keys = range.slice(1).map(s => `note:josephus/${at}.${s.n}`);
        if (chapter) keys.push(`note:josephus/${at}.ch${chapter}`);
        titled.push({
          place: `${at}.${chapter ? `ch${chapter}` : start} (${span})`,
          heads: chunks.flatMap(chunk => headings(chunk.node)),
        });
        chapters.push({
          object: [work, book].filter(Boolean).join('-'),
          at: `${at}.${start}`,
          id: `note:josephus/${at}.${start}`,
          k: keys,
          h: chapter
            ? `Josephus, ${title} ${book}, chapter ${chapter} (${span})`
            : `Josephus, ${title} ${span}`,
          blocks: range.map(
            section => `§${section.n} ${blocks(section.node).join(' ')}`,
          ),
          supplied: range.map(section => everyWord(section.node)).join(' '),
          by: 'Perseus',
          book: at,
          bookText: wholes.get(book ?? '') ?? '',
        } as ArticleElement);
      });
      if (titled.some(({heads}) => heads.length))
        rows.push(contents([work, book!], title, titled));
      rows.push(...chapters);
    }
  }
  if (!rows.length) throw spec('No sections', 'josephus', 'inputs');
  return bounded(rows);
}

/**
 * The articles of a book together hold exactly the words of its file, so
 * no section is left out or repeated however the units were cut.
 */
function checkBooks(
  rows: readonly BookElement[],
  stored: ReadonlyMap<string, Rec[]>,
) {
  const bodies = new Map(
    [...stored.values()].flat().map(r => [String(r.id), String(r.b)]),
  );
  const chapters = rows.filter(row => row.book);
  return [...groupObjects(chapters, row => row.book)].flatMap(
    ([book, list]) => {
      const units = list as BookElement[];
      const count = new Map<string, number>();
      const add = (value: string, step: number) => {
        for (const word of words(value))
          count.set(word, (count.get(word) ?? 0) + step);
      };
      add(units[0].bookText, 1);
      for (const unit of units)
        add((bodies.get(unit.id) ?? '').replace(/^§\d+ /gm, ''), -1);
      const [word] = [...count].find(([, n]) => n !== 0) ?? [];
      return word === undefined
        ? []
        : [{at: book, detail: `b: the book's words differ, first "${word}"`}];
    },
  );
}

const key = (row: ArticleElement) => articleKey('josephus', row.object);

export const adapter: Adapter = {
  read,
  map: rows => mapArticles(rows as ArticleElement[], key),
  check: (rows, stored, options) => [
    ...checkArticles(rows as ArticleElement[], key, stored, options?.preserved),
    ...checkBooks(rows as BookElement[], stored),
  ],
};
