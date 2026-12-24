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
/** Books 67–86 of the references, after the sixty-six of the two Testaments. */
const OTHER_BOOKS =
  'Tob Jdt EsthGr Wis Sir Bar EpJer PrAzar Sus Bel 1Macc 2Macc 3Macc 4Macc 1Esd 2Esd PrMan AddPs Odes PssSol'.split(
    ' ',
  );
/** An optional letter for the text, then book, chapter, verse and word. */
const CODE = /^([HAGLV])?(\d{3})(\d{3})(\d{3})\d{5}$/;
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
  if (!book || !(BOOKS as readonly string[]).includes(book))
    return {s: code.trim()};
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
    return node.replace(TARGET, (_, book: string, key: string) =>
      known ? linked(known, book, key) : '',
    );
  if (node.tag === 'Image') return '';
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
          .join('–'),
      )
      .join(', ');
  const inner = node.children.map(child => wording(child, at, known)).join('');
  const target = /^([A-Z]+):([\d.]+)$/.exec(node.attrs.target ?? '');
  return target && known ? inner + linked(known, target[1], target[2]) : inner;
}

const plain = (node: XmlNode | string): string =>
  typeof node === 'string' ? node : node.children.map(plain).join('');

const child = (node: XmlNode | undefined, tag: string) =>
  node && elements(node, tag)[0];
const children = (node: XmlNode | undefined, tag: string, item: string) => {
  const list = child(node, tag);
  return list ? elements(list, item) : [];
};

interface Entry {
  file: string;
  key: string;
  node: XmlNode;
}

function article(entry: Entry, known: Known): ArticleElement {
  const at = `${entry.file}.${entry.key}`;
  const out: string[] = [];
  /** The same wording in the same order, without what the body adds. */
  const supplied: string[] = [];
  const add = (
    nodes: readonly (XmlNode | string | undefined)[],
    prefix = '',
    between = ' ',
  ) => {
    const parts = nodes.filter(node => node !== undefined);
    const value = collapse(
      parts.map(node => wording(node, at, known)).join(between),
    );
    if (value) out.push(prefix + value);
    supplied.push(...parts.map(node => wording(node, at)));
  };
  const lemmas: string[] = [];
  const verses = new Map<string, Rec>();
  const title = child(entry.node, 'Title');
  const heading = collapse(title ? wording(title, at) : '');
  const intro = child(entry.node, 'Intro');
  if (intro) add([intro]);
  /* A contents line is a link element, or the attributes of an empty item. */
  for (const item of children(entry.node, 'Index', 'IndexItem')) {
    const {Number: number, Description: description, Target: to} = item.attrs;
    if (to === undefined) add([item], '- ');
    else {
      const [book, key] = to.split(':');
      out.push(
        `- ${collapse(`${number} ${description}`)}${linked(known, book, key)}`,
      );
      supplied.push(number, description);
    }
  }
  for (const section of children(entry.node, 'Sections', 'Section')) {
    add([child(section, 'Heading'), child(section, 'SubHeading')], '# ');
    for (const set of children(section, 'LanguageSets', 'LanguageSet')) {
      const lemma = child(set, 'Lemma');
      add([lemma, child(set, 'Transliteration')], '- ');
      if (lemma) lemmas.push(...plain(lemma).split(/[,;]/));
      for (const reference of children(set, 'References', 'Reference')) {
        const {n} = verse(plain(reference), at);
        if (n) verses.set(n, {s: plain(reference).trim(), n});
      }
    }
    for (const paragraph of children(section, 'Paragraphs', 'Paragraph'))
      add([paragraph]);
  }
  const keys = [
    ...heading
      .toLowerCase()
      .split(/[,;]/)
      .map(term => `subj:${term.trim()}`),
    ...lemmas.map(lemma => `lemma:${lemma.trim()}`),
  ].filter(
    key =>
      !/:$/.test(key) &&
      !/\s/.test(key.split(':')[0]) &&
      Buffer.byteLength(key) <= 96,
  );
  return compact({
    object: entry.file,
    at,
    id: id(entry.file, entry.key),
    k: [...new Set(keys)],
    p: [...verses.values()],
    h: heading,
    blocks: out,
    supplied: supplied.join(''),
    by: 'UBS',
  }) as unknown as ArticleElement;
}

function read(inputs: ReadonlyMap<string, Uint8Array>): ArticleElement[] {
  const entries: Entry[] = [];
  for (const file of FILES) {
    const name = `${file}.xml`;
    const bytes = inputs.get(name);
    if (!bytes) continue;
    const root = parseXml(text(bytes), name);
    for (const node of elements(root)) {
      const key = node.attrs.Key;
      if (node.tag !== 'ThemLex_Entry' || !/^\d+(\.\d+)*$/.test(key ?? ''))
        throw spec('Entry outside the declared layout', name, node.tag);
      entries.push({file, key, node});
    }
  }
  if (!entries.length)
    throw spec('Input has no entries', 'ubs-realia', 'ThemLex_Entry');
  const known = new Set(entries.map(entry => id(entry.file, entry.key)));
  return bounded(
    entries
      .map(entry => article(entry, known))
      .filter(row => row.blocks?.length),
  );
}

const key = (row: ArticleElement) => articleKey('ubs-realia', row.object);

export const adapter: Adapter = {
  read,
  map: rows => mapArticles(rows as ArticleElement[], key),
  check: (rows, stored, options) =>
    checkArticles(rows as ArticleElement[], key, stored, options?.preserved),
};
