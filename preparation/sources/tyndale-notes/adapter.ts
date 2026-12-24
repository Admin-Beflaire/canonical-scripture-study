/** Tyndale Open Study Notes: notes, book introductions, theme notes and profiles. See spec.md. */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  bounded,
  checkArticles,
  mapArticles,
} from '../../src/common/articles.ts';
import type {ArticleElement} from '../../src/common/articles.ts';
import {compact} from '../../src/common/text.ts';
import {
  blocks,
  everyWord,
  items,
  references,
} from '../../src/readers/tyndale.ts';
import type {Item} from '../../src/readers/tyndale.ts';
import {zipMembers} from '../../src/readers/zip.ts';

const FOLDER = 'Tyndale Open Study Notes/';
const FILES = [
  'StudyNotes',
  'BookIntroSummaries',
  'BookIntros',
  'ThemeNotes',
  'Profiles',
] as const;
const OMITTED = /^(_.*|CONTENTS)\.txt$|^$/;
/** Item type → the part of identifiers before the provider's name. */
const PREFIX: Record<string, string> = {
  StudyNote: '',
  BookIntroSummary: 'summary.',
  BookIntro: 'intro.',
  ThemeNote: 'theme.',
  Profile: 'profile.',
};
const id = (type: string, name: string) =>
  `note:tyndale-notes/${PREFIX[type]}${name}`;

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

/** The passages a note treats; all must be in the verse list. */
function passages(item: Item): Rec[] {
  const found = references(item.refs ?? '');
  if (found.some(ref => ref.n === undefined))
    throw spec('Passage outside the verse list', item.at, item.refs ?? '');
  return found;
}

function read(name: string, archive: Uint8Array): ArticleElement[] {
  const files = new Map<string, Item[]>();
  for (const [member, data] of zipMembers(archive, name)) {
    const file = member.startsWith(FOLDER) ? member.slice(FOLDER.length) : '';
    const known = FILES.find(f => file === `${f}.xml`);
    if (known) files.set(known, items(member, data()));
    else if (!member.startsWith(FOLDER) || !OMITTED.test(file))
      throw spec('Unknown file in the archive', name, member);
  }
  const missing = FILES.find(file => !files.get(file)?.length);
  if (missing) throw spec('Archive lacks a file', name, missing);
  /** A book's introduction by its passage, which the short summary links to. */
  const intros = new Map(
    files.get('BookIntros')!.map(item => [item.refs, id(item.type, item.name)]),
  );
  const rows = FILES.flatMap(file =>
    files.get(file)!.map((item): ArticleElement => {
      if (!(item.type in PREFIX) || !item.refs)
        throw spec('Item outside the declared layout', item.at, item.type);
      const p = passages(item);
      const [first] = [p[0].n].flat().map(String);
      const [book] = first.split('.');
      const body = blocks(item.body, () => undefined);
      const intro =
        item.type === 'BookIntroSummary' ? intros.get(item.refs) : undefined;
      /* A full introduction is indexed at its first verse only, so that it
         does not come with every verse of the book; the summary names it. */
      const at = item.type === 'BookIntro' ? [{s: item.refs, n: first}] : p;
      return compact({
        object:
          item.type === 'StudyNote'
            ? book.toLowerCase()
            : PREFIX[item.type].slice(0, -1),
        at: item.at,
        id: id(item.type, item.name),
        k:
          item.type === 'ThemeNote' || item.type === 'Profile'
            ? [`subj:${(item.title ?? '').toLowerCase()}`]
            : undefined,
        p: at,
        h: item.title ?? item.refs,
        blocks: intro ? [...body.blocks, `[[${intro}]]`] : body.blocks,
        supplied: everyWord(item.body),
        refs: body.refs,
        by: 'Tyndale',
      }) as unknown as ArticleElement;
    }),
  );
  return bounded(rows);
}

const key = (row: ArticleElement) => articleKey('tyndale-notes', row.object);

export const adapter: Adapter = {
  read: inputs => [...inputs].flatMap(([name, bytes]) => read(name, bytes)),
  map: rows => mapArticles(rows as ArticleElement[], key),
  check: (rows, stored, options) =>
    checkArticles(rows as ArticleElement[], key, stored, options?.preserved),
};
