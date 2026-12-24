/** The XML of the Tyndale open resources: items with a title, references and a body of paragraphs. */
import {OpError} from '../errors.ts';
import {bookReferences, collapse} from '../common/articles.ts';
import type {Rec} from '../context.ts';
import {text} from '../common/keys.ts';
import {elements, parseXml} from './xml.ts';
import type {XmlNode} from './xml.ts';

/** The provider's book codes that differ from OSIS. */
const BOOKS = new Map(
  Object.entries({
    '1Thes': '1Thess',
    '2Thes': '2Thess',
    Hagg: 'Hag',
    Pr: 'Prov',
    '1Jn': '1John',
    '2Jn': '2John',
    '3Jn': '3John',
    Jon: 'Jonah',
    Jos: 'Josh',
    Mt: 'Matt',
    Esther: 'Esth',
    Tb: 'Tob',
    Wisd: 'Wis',
    Ecclus: 'Sir',
  }),
);

/** The provider counts fourteen verses in 2 Corinthians 13; the verse list counts thirteen. */
const RENUMBERED: Record<string, string> = {
  '2Cor.13.14': '2Cor.13.13',
  '2Cor.13.12-13': '2Cor.13.12',
  '2Cor.13.11-14': '2Cor.13.11-13',
  '2Cor.1.1-13.14': '2Cor.1.1-13.13',
};

export const references = (supplied: string): Rec[] =>
  bookReferences(RENUMBERED[supplied] ?? supplied, BOOKS).map(ref => ({
    ...ref,
    s: supplied,
  }));

export interface Item {
  type: string;
  name: string;
  title?: string;
  refs?: string;
  body: XmlNode;
  at: string;
}

export function items(member: string, bytes: Uint8Array): Item[] {
  const root = parseXml(text(bytes), member);
  return elements(root, 'item').map(item => {
    const child = (tag: string) => elements(item, tag)[0];
    const value = (tag: string) => child(tag) && collapse(plain(child(tag)));
    const {typename: type, name} = item.attrs;
    const body = child('body');
    if (!type || !name || !body)
      throw new OpError('spec', 'Item outside the declared layout', [
        {at: member, detail: name ?? type ?? 'item'},
      ]);
    return {
      type,
      name,
      title: value('title'),
      refs: value('refs'),
      body,
      at: `${member}#${name}`,
    };
  });
}

/** All text of a node, as supplied. */
export const plain = (node: XmlNode | string): string =>
  typeof node === 'string' ? node : node.children.map(plain).join('');

/** Elements that separate words: paragraphs, cells and the provider's spaces. */
const APART = new Set(['p', 'tr', 'td', 'tab', 'x2002', 'include_items']);

/**
 * Every word of a node for the stage check: the text of all of it, apart where
 * an element separates words, with a fraction apart from its whole number.
 */
export function everyWord(node: XmlNode): string {
  let out = '';
  const walk = (child: XmlNode | string) => {
    if (typeof child === 'string') {
      out += child;
      return;
    }
    if (APART.has(child.tag)) out += ' ';
    if (
      child.attrs.class === 'sup' &&
      /\d$/.test(out) &&
      /^\d/.test(plain(child))
    )
      out += ' ';
    child.children.forEach(walk);
    if (APART.has(child.tag)) out += ' ';
  };
  walk(node);
  return out;
}

/** The text of children in order; a fraction's numerator stands apart from a whole number. */
const joined = (
  node: XmlNode,
  render: (child: XmlNode | string) => string,
): string =>
  node.children.reduce<string>((out, child) => {
    const value = render(child);
    const fraction =
      typeof child !== 'string' &&
      child.attrs.class === 'sup' &&
      /^\d+$/.test(plain(child));
    return fraction && /\d$/.test(out) ? `${out} ${value}` : out + value;
  }, '');

/** What a link or an inclusion points at, as an article identifier. */
export type Target = (kind: string, name: string) => string | undefined;

const ITEM = /^\?item=(.+)_(Article|Textbox|Chart|Map|Picture)_[A-Za-z]+$/;

/**
 * The body as blocks: paragraphs, headings (`# `), table rows with their cells
 * between bars, and a link line for each included box. `refs` collects the
 * Bible references of the body's links.
 */
export function blocks(
  body: XmlNode,
  target: Target,
): {blocks: string[]; refs: Rec[]} {
  const out: string[] = [];
  const refs = new Map<string, Rec>();
  const inline = (node: XmlNode | string): string => {
    if (typeof node === 'string') return node;
    if (node.tag === 'tab' || node.tag === 'x2002') return ' ';
    const value = joined(node, inline);
    const inner = node.tag === 'p' ? ` ${value} ` : value;
    const href = node.tag === 'a' ? (node.attrs.href ?? '') : '';
    if (href.startsWith('?bref='))
      for (const ref of references(href.slice('?bref='.length)))
        refs.set(JSON.stringify(ref), ref);
    const link = ITEM.exec(href);
    const id = link && target(link[2], link[1]);
    return id ? `${inner} [[${id}]]` : inner;
  };
  const push = (value: string, prefix = '') => {
    if (collapse(value)) out.push(prefix + collapse(value));
  };
  const block = (node: XmlNode) => {
    if (node.tag === 'include_items') {
      const source = node.attrs.src ?? '';
      const kind = source.includes('Textboxes')
        ? 'Textbox'
        : source.includes('Charts')
          ? 'Chart'
          : '';
      const id = kind && target(kind, node.attrs.name);
      if (id) out.push(`[[${id}]]`);
    } else if (node.tag === 'table') {
      for (const row of elements(node, 'tr'))
        push(
          elements(row, 'td')
            .map(cell => collapse(inline(cell)))
            .join(' | '),
        );
    } else if (node.tag === 'p')
      push(
        inline(node),
        /^h\d|-h\d|title$/.test(node.attrs.class ?? '') ? '# ' : '',
      );
    else push(inline(node));
  };
  let loose = '';
  for (const child of body.children) {
    if (typeof child === 'string') loose += child;
    else {
      push(loose);
      loose = '';
      block(child);
    }
  }
  push(loose);
  return {blocks: out, refs: [...refs.values()]};
}
