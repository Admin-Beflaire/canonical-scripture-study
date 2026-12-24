/** A small reader for the well-formed XML of article sources: elements, text and entities. */
import {OpError} from '../errors.ts';

export interface XmlNode {
  tag: string;
  attrs: Readonly<Record<string, string>>;
  children: (XmlNode | string)[];
}

const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>|<(\/?)([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;
const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function parseXml(source: string, name: string): XmlNode {
  const fail = (detail: string) =>
    new OpError('spec', 'Input is not the expected XML', [{at: name, detail}]);
  const decode = (value: string) =>
    value.replace(/&([^;&\s]+);/g, (all, entity: string) => {
      if (entity[0] !== '#') {
        const named = NAMED[entity];
        if (named === undefined) throw fail(`entity ${all}`);
        return named;
      }
      return String.fromCodePoint(
        entity[1] === 'x'
          ? parseInt(entity.slice(2), 16)
          : Number(entity.slice(1)),
      );
    });
  const top: XmlNode = {tag: '', attrs: {}, children: []};
  const open = [top];
  const xml = source.replace(/^\uFEFF/, '');
  let at = 0;
  while (at < xml.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(xml);
    if (!m) throw fail(`offset ${at}`);
    at = TOKEN.lastIndex;
    const [, cdata, close, tag, attributes, empty, chars] = m;
    const parent = open[open.length - 1];
    if (chars !== undefined) parent.children.push(decode(chars));
    else if (cdata !== undefined) parent.children.push(cdata);
    else if (tag === undefined) continue;
    else if (close) {
      if (parent.tag !== tag || open.length === 1) throw fail(`</${tag}>`);
      open.pop();
    } else {
      const attrs: Record<string, string> = {};
      for (const [, key, double, single] of attributes.matchAll(ATTRIBUTE))
        attrs[key] = decode(double ?? single);
      const node = {tag, attrs, children: []};
      parent.children.push(node);
      if (!empty) open.push(node);
    }
  }
  const root = top.children.find(child => typeof child !== 'string');
  if (open.length !== 1 || !root) throw fail('unclosed element');
  return root;
}

export const elements = (node: XmlNode, tag?: string): XmlNode[] =>
  node.children.filter(
    (child): child is XmlNode =>
      typeof child !== 'string' && (!tag || child.tag === tag),
  );
