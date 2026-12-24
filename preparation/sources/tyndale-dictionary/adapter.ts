/** Tyndale Open Bible Dictionary: articles, text boxes and charts. See spec.md. */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  bounded,
  checkArticles,
  mapArticles,
} from '../../src/common/articles.ts';
import type {ArticleElement} from '../../src/common/articles.ts';
import {compact} from '../../src/common/text.ts';
import {blocks, everyWord, items} from '../../src/readers/tyndale.ts';
import type {Item} from '../../src/readers/tyndale.ts';
import {zipMembers} from '../../src/readers/zip.ts';

const MEMBER =
  /^(Articles\/([A-Z]+)|Textboxes\/Textboxes|Charts\/Charts)\.xml$/;
/** Pictures, maps and their files, the introduction and the notes on the download. */
const OMITTED = /^(Maps\/|Pictures\/|_|CONTENTS\.txt$)|\/$/;
const PREFIX: Record<string, string> = {
  Article: '',
  Textbox: 'box.',
  Chart: 'chart.',
};
const id = (kind: string, name: string) =>
  `note:tyndale-dictionary/${PREFIX[kind]}${name}`;

/**
 * The headword of a title without the star the provider puts on it: in full,
 * without a qualifier in parentheses, and before the comma of an inverted form.
 */
const terms = (title: string) => {
  const term = title.replace(/\*/g, '').toLowerCase().trim();
  const unqualified = term.replace(/ *\([^)]*\)/g, '').trim();
  return [...new Set([term, unqualified, unqualified.split(',')[0].trim()])];
};

function read(name: string, archive: Uint8Array): ArticleElement[] {
  const files: [string, Item[]][] = [];
  for (const [member, data] of zipMembers(archive, name)) {
    const match = MEMBER.exec(member);
    if (match)
      files.push([
        match[2] ?? member.split('/')[0],
        items(member, data()).filter(item => item.type !== 'DictionaryLetter'),
      ]);
    else if (!OMITTED.test(member))
      throw new OpError('spec', 'Unknown file in the archive', [
        {at: name, detail: member},
      ]);
  }
  files.sort(([a], [b]) => (a < b ? -1 : 1));
  const all = files.flatMap(([, list]) => list);
  if (!all.length)
    throw new OpError('spec', 'Archive has no articles', [
      {at: name, detail: 'Articles'},
    ]);
  const known = new Set(
    all
      .filter(item => item.type in PREFIX)
      .map(item => id(item.type, item.name)),
  );
  const target = (kind: string, to: string) =>
    kind in PREFIX && known.has(id(kind, to)) ? id(kind, to) : undefined;
  const rows = files.flatMap(([part, list]) =>
    list.map((item): ArticleElement => {
      if (!(item.type in PREFIX) || !item.title)
        throw new OpError('spec', 'Item outside the declared layout', [
          {at: item.at, detail: item.type},
        ]);
      const body = blocks(item.body, target);
      return compact({
        object: part.toLowerCase(),
        at: item.at,
        id: id(item.type, item.name),
        k: terms(item.title).map(term => `subj:${term}`),
        h: item.title,
        blocks: body.blocks,
        supplied: everyWord(item.body),
        refs: body.refs,
        by: 'Tyndale',
      }) as unknown as ArticleElement;
    }),
  );
  return bounded(rows);
}

const key = (row: ArticleElement) =>
  articleKey('tyndale-dictionary', row.object);

export const adapter: Adapter = {
  read: inputs => [...inputs].flatMap(([name, bytes]) => read(name, bytes)),
  map: rows => mapArticles(rows as ArticleElement[], key),
  check: (rows, stored, options) =>
    checkArticles(rows as ArticleElement[], key, stored, options?.preserved),
};
