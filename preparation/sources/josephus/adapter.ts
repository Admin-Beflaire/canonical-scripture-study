/** Josephus: one article per section of the English translation with its Greek. See spec.md. */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  checkArticles,
  collapse,
  mapArticles,
} from '../../src/common/articles.ts';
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
/** English sections the file numbers with their chapter number instead of the Greek section. */
const MISNUMBERED: Record<string, number> = {'ant.17.13': 339};

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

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
    for (const book of new Set(greek.map(section => section.book))) {
      const at = [work, book].filter(Boolean).join('.');
      const original = greek.filter(section => section.book === book);
      const chunks = english
        .filter(section => section.book === book)
        .map(chunk => ({
          ...chunk,
          n: MISNUMBERED[`${at}.${chunk.n}`] ?? chunk.n,
        }));
      const numbers = original.map(section => section.n);
      const starts = chunks.map(chunk => numbers.indexOf(chunk.n));
      if (
        starts[0] !== 0 ||
        starts.some((start, i) => i > 0 && start <= starts[i - 1])
      )
        throw spec('English sections do not follow the Greek', at, work);
      chunks.forEach((chunk, i) => {
        const range = original.slice(starts[i], starts[i + 1]);
        const last = range[range.length - 1].n;
        const greekBlocks = range.map(
          section => `§${section.n} ${blocks(section.node).join(' ')}`,
        );
        rows.push({
          object: [work, book].filter(Boolean).join('-'),
          at: `${at}.${chunk.n}`,
          id: `note:josephus/${at}.${chunk.n}`,
          k: range.slice(1).map(s => `note:josephus/${at}.${s.n}`),
          h: `Josephus, ${title} ${book ? `${book}.` : ''}${chunk.n}${last > chunk.n ? `–${last}` : ''}`,
          blocks: [...blocks(chunk.node), ...greekBlocks],
          supplied: [chunk.node, ...range.map(s => s.node)]
            .map(wording)
            .join(''),
          by: 'Perseus',
        });
      });
    }
  }
  if (!rows.length) throw spec('No sections', 'josephus', 'inputs');
  return rows;
}

const key = (row: ArticleElement) => articleKey('josephus', row.object);

export const adapter: Adapter = {
  read,
  map: rows => mapArticles(rows as ArticleElement[], key),
  check: (rows, stored, options) =>
    checkArticles(rows as ArticleElement[], key, stored, options?.preserved),
};
