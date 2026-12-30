/** UBS handbooks on animals, plants and human-made things: one article per entry. See spec.md. */
import {
  articleKey,
  BOOKS,
  READER_BOOKS,
} from '@css/contracts/src/data/index.ts';
import type {Adapter, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  bounded,
  checkArticles,
  collapse,
  mapArticles,
  verseLabel,
} from '../../src/common/articles.ts';
import type {ArticleElement} from '../../src/common/articles.ts';
import {text} from '../../src/common/keys.ts';
import {compact} from '../../src/common/text.ts';
import {elements, parseXml} from '../../src/readers/xml.ts';
import type {XmlNode} from '../../src/readers/xml.ts';

const FILES = ['fauna', 'flora', 'realia'] as const;
/** The handbooks whose sections on translation are mostly advice for other languages. */
const ADVISING: readonly string[] = ['fauna', 'flora'];
/** A paragraph that discusses a verse, by its code, or a word of the text. */
const EVIDENCE = /\d{14}|\b(?:Hebrew|Aramaic|Greek|Septuagint|literally)\b/;
/** Entries about the handbook itself, with all entries under them: its introduction, word lists and book lists. */
const APPARATUS = /\b(?:Glossary|Bibliography)$/;
/** Books 67–86 of the references, after the sixty-six of the two Testaments. */
const OTHER_BOOKS =
  'Tob Jdt EsthGr Wis Sir Bar EpJer PrAzar Sus Bel 1Macc 2Macc 3Macc 4Macc 1Esd 2Esd PrMan AddPs Odes PssSol'.split(
    ' ',
  );
/** An optional letter for the text, then book, chapter, verse and word. */
const CODE = /^([HAGLV])?(\d{3})(\d{3})(\d{3})\d{5}$/;
/** A reference code, alone or in running or loose text. */
const CODES = /[HAGLV]?\d{14}/g;
/** A code the files supply one digit short: no verse can be read from it. */
const SHORT = /\b[HAGLV]\d{13}\b/g;
/** A link written into a title: `1.1.6 Sickle<REALIA:1.1.6>`. */
const TARGET = /<([A-Z]+):([\d.]+)>/g;

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

interface Verse {
  /** The verse as written in a body. */
  s: string;
  /** Its label in the article's passages, when the verse can be addressed. */
  n?: string;
}

/**
 * A reference code. Old Testament verses of the Hebrew text keep the Hebrew
 * numbering; other verses are addressed when the verse list has them.
 */
function verse(code: string, at: string): Verse {
  const m = CODE.exec(code.trim());
  const [, letter, b, c, v] = m ?? [];
  const number = Number(b);
  const book =
    number >= 1 && number <= 66
      ? READER_BOOKS[number - 1]
      : OTHER_BOOKS[number - 67];
  const chapter = Number(c);
  const label = `${book}.${chapter}.${Number(v)}`;
  if (!m || (!book && number < 87))
    throw spec('Reference outside the declared form', at, code);
  /* A book the verse list cannot name is left out. */
  if (!book || !(BOOKS as readonly string[]).includes(book)) return {s: ''};
  if (!Number(v)) return {s: chapter ? `${book}.${chapter}` : book};
  const hebrew = number <= 39 && letter !== 'G' && letter !== 'V';
  if (hebrew) return {s: `${label} (Hebrew numbering)`, n: `heb-mt:${label}`};
  return {
    s: label,
    n:
      letter === 'V'
        ? undefined
        : verseLabel(book, `${chapter}`, v.replace(/^0+/, '')),
  };
}

type Known = ReadonlySet<string>;

const id = (file: string, key: string) => `note:ubs-realia/${file}.${key}`;

/** The article a written target names, when the handbooks have it. */
const linked = (known: Known, book: string, key: string) => {
  const to = id(book.toLowerCase(), key);
  return known.has(to) ? ` [[${to}]]` : '';
};

/** The wording of a node: verse codes written out, links named, pictures left out. */
function wording(node: XmlNode | string, at: string, known?: Known): string {
  if (typeof node === 'string')
    return node
      .replace(TARGET, (_, book: string, key: string) =>
        known ? linked(known, book, key) : '',
      )
      .replace(CODES, code => verse(code, at).s)
      .replace(SHORT, '');
  if (node.tag === 'Image') return '';
  if (node.tag === 'sup') return `${plain(node)} `;
  const written = node.tag === 's' ? plain(node).trim().split(/\s+/) : [];
  if (
    written.length &&
    written.every(w => w.split('-').every(c => CODE.test(c)))
  )
    return written
      .map(codes =>
        codes
          .split('-')
          .map(code => verse(code, at).s)
          .filter(Boolean)
          .join('–'),
      )
      .filter(Boolean)
      .join(', ');
  /* A reference or link written against a word stands apart from it. */
  let reference = false;
  const inner = node.children.reduce<string>((out, child) => {
    const value = wording(child, at, known);
    const code = typeof child !== 'string' && /^[sl]$/.test(child.tag);
    const apart =
      (code && /\p{L}$/u.test(out)) || (reference && /^\p{L}/u.test(value));
    reference = code;
    return apart ? `${out} ${value}` : out + value;
  }, '');
  const target = /^([A-Z]+):([\d.]+)$/.exec(node.attrs.target ?? '');
  return target && known ? inner + linked(known, target[1], target[2]) : inner;
}

const plain = (node: XmlNode | string): string =>
  typeof node === 'string' ? node : node.children.map(plain).join('');

const child = (node: XmlNode, tag: string) => elements(node, tag)[0];

interface Entry {
  file: string;
  key: string;
  node: XmlNode;
}

/**
 * The node with only the evidence of its sections on translation, at any depth:
 * the paragraphs that discuss a verse or a word of the text.
 */
const withoutAdvice = (node: XmlNode, inside = false): XmlNode => ({
  ...node,
  children: node.children.flatMap((item): (XmlNode | string)[] => {
    if (typeof item === 'string') return [item];
    if (inside && item.tag === 'Paragraph')
      return EVIDENCE.test(plain(item)) ? [item] : [];
    const own = item.tag === 'Section' && item.attrs.Content === 'translation';
    const kept = withoutAdvice(item, inside || own);
    return own && !paragraphs(kept) ? [] : [kept];
  }),
});
const paragraphs = (node: XmlNode): number =>
  elements(node).reduce(
    (n, item) => n + (item.tag === 'Paragraph' ? 1 : paragraphs(item)),
    0,
  );

/** A marker the provider left before a word it did not enclose. */
const MARKER = /\\(?:grk|lat|ref)\b/g;

/**
 * Every word of a node for the stage check: all text of it but reference codes,
 * written link targets and stray markers, with a verse number apart from its word.
 */
function everyWord(node: XmlNode | string): string {
  if (typeof node === 'string')
    return node
      .replace(TARGET, ' ')
      .replace(CODES, ' ')
      .replace(SHORT, ' ')
      .replace(MARKER, ' ');
  if (node.tag === 'BibleImages') return ' ';
  const inner = node.children.map(everyWord).join('');
  if (['i', 'b', 'u', 'a'].includes(node.tag)) return inner;
  if (node.tag === 'sup') return `${inner} `;
  const items = node.tag === 'IndexItem' ? node.attrs : {};
  return ` ${items.Number ?? ''} ${items.Description ?? ''} ${inner} `;
}

/** The reference codes anywhere in a `References` element, wrapped or loose. */
const codesOf = (node: XmlNode) =>
  node.children.flatMap(item => plain(item).match(CODES) ?? []);

/**
 * The words of one language: the lemma and transliteration, then the verses
 * given for them. Words written outside their elements stay where they stand.
 */
function language(set: XmlNode, at: string, known: Known) {
  const written: string[] = [];
  const lemmas: string[] = [];
  const verses: {code: string; verse: Verse}[] = [];
  for (const child of set.children) {
    if (typeof child !== 'string' && child.tag === 'References') {
      for (const code of codesOf(child))
        verses.push({code, verse: verse(code, at)});
      const rest = collapse(everyWord(child));
      if (rest.match(/\p{L}/u)) written.push(rest);
      continue;
    }
    /* A code left outside its element is a verse of the word, like the others. */
    const loose = typeof child === 'string' ? (child.match(CODES) ?? []) : [];
    for (const code of loose) verses.push({code, verse: verse(code, at)});
    const value = collapse(
      wording(
        typeof child === 'string' ? child.replace(CODES, ' ') : child,
        at,
        known,
      ).replace(MARKER, ''),
    );
    if (!value) continue;
    written.push(value);
    const marked = typeof child === 'string' && /\\(?:grk|lat)/.test(child);
    if (marked || (typeof child !== 'string' && child.tag === 'Lemma'))
      lemmas.push(...value.split(/[,;]/));
  }
  const list = verses
    .map(({verse: v}) => v.s.replace(/ \(.*\)$/, ''))
    .filter(Boolean);
  const line = [written.join(' '), list.join(', ')].filter(Boolean).join(': ');
  return {line, lemmas, verses};
}

/** The terms of a title, also those inside and outside its parentheses. */
function subjects(title: string): string[] {
  const lower = title.toLowerCase();
  const inside = [...lower.matchAll(/\(([^)]*)\)/g)].map(m => m[1]);
  const outside = lower.replace(/\([^)]*\)?/g, ' ');
  return [lower, ...[outside, ...inside].flatMap(part => part.split(/[,;]/))]
    .map(collapse)
    .filter(Boolean)
    .map(term => `subj:${term}`);
}

function article(entry: Entry, known: Known): ArticleElement {
  const at = `${entry.file}.${entry.key}`;
  const out: string[] = [];
  const add = (node: XmlNode | string, prefix = '') => {
    const value = collapse(wording(node, at, known).replace(MARKER, ''));
    if (value) out.push(prefix + value);
  };
  const lemmas: string[] = [];
  const verses = new Map<string, Rec>();
  let heading = '';
  /* Every child in its order; several of the containers occur more than once. */
  const walk = (node: XmlNode | string) => {
    if (typeof node === 'string') return add(node);
    switch (node.tag) {
      case 'Title':
        heading = collapse(wording(node, at));
        return;
      case 'BibleImages':
        return;
      case 'Heading':
      case 'SubHeading':
        return add(node, '# ');
      case 'IndexItem': {
        const {
          Number: number,
          Description: description,
          Target: to,
        } = node.attrs;
        if (to === undefined) return add(node, '- ');
        const [book, key] = to.split(':');
        out.push(
          `- ${collapse(`${number} ${description}`)}${linked(known, book, key)}`,
        );
        return;
      }
      case 'LanguageSet': {
        const set = language(node, at, known);
        if (set.line) out.push(`- ${set.line}`);
        lemmas.push(...set.lemmas);
        for (const {code, verse: v} of set.verses)
          if (v.n) verses.set(v.n, {s: code, n: v.n});
        return;
      }
      case 'Paragraph':
        return add(node);
      default:
        node.children.forEach(walk);
    }
  };
  entry.node.children.forEach(walk);
  const title = child(entry.node, 'Title');
  const keys = [
    ...subjects(heading),
    ...lemmas.map(lemma => `lemma:${collapse(lemma)}`),
  ].filter(key => !/:$/.test(key) && Buffer.byteLength(key) <= 96);
  return compact({
    object: entry.file,
    at,
    id: id(entry.file, entry.key),
    k: [...new Set(keys)],
    p: [...verses.values()],
    h: heading,
    blocks: out,
    supplied: entry.node.children
      .filter(c => c !== title)
      .map(everyWord)
      .join(' '),
    by: 'UBS',
  }) as unknown as ArticleElement;
}

function read(inputs: ReadonlyMap<string, Uint8Array>): ArticleElement[] {
  const entries: Entry[] = [];
  const apparatus: string[] = [];
  for (const file of FILES) {
    const name = `${file}.xml`;
    const bytes = inputs.get(name);
    if (!bytes) continue;
    const root = parseXml(text(bytes), name);
    for (const node of elements(root)) {
      const key = node.attrs.Key;
      if (node.tag !== 'ThemLex_Entry' || !/^\d+(\.\d+)*$/.test(key ?? ''))
        throw spec('Entry outside the declared layout', name, node.tag);
      const title = plain(child(node, 'Title') ?? '').trim();
      const place = `${file}.${key}.`;
      if (key === '0' || APPARATUS.test(title)) apparatus.push(place);
      if (/^0\./.test(key) || apparatus.some(top => place.startsWith(top)))
        continue;
      entries.push({
        file,
        key,
        node: ADVISING.includes(file) ? withoutAdvice(node) : node,
      });
    }
  }
  if (!entries.length)
    throw spec('Input has no entries', 'ubs-realia', 'ThemLex_Entry');
  /* Links name only entries that have wording, so these are found first. */
  const all = new Set(entries.map(entry => id(entry.file, entry.key)));
  const kept = entries.filter(entry => article(entry, all).blocks);
  const known = new Set(kept.map(entry => id(entry.file, entry.key)));
  return bounded(kept.map(entry => article(entry, known)));
}

const key = (row: ArticleElement) => articleKey('ubs-realia', row.object);

/** No body may show a reference code: a code is written as its verse or left out. */
const rawCodes = (stored: ReadonlyMap<string, Rec[]>) =>
  [...stored.values()]
    .flat()
    .filter(record => /\d{11}/.test(String(record.b)))
    .map(record => ({
      at: String(record.id),
      detail: 'b: a raw reference code',
    }));

export const adapter: Adapter = {
  read,
  map: rows => mapArticles(rows as ArticleElement[], key),
  check: (rows, stored, options) => [
    ...checkArticles(rows as ArticleElement[], key, stored, options?.preserved),
    ...rawCodes(stored),
  ],
};
