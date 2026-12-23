/** Translation Words adapter: see spec.md in this directory. */
import {articleKey, READER_BOOKS} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import {text} from '../../src/common/keys.ts';
import {NRSVA} from '../../src/common/nrsva.ts';
import {compact} from '../../src/common/text.ts';
import {zipMembers} from '../../src/readers/zip.ts';

const FILE = /^en_tw\/bible\/((?:kt|names|other)\/[a-z0-9_-]+)\.md$/;
const HEADING = /^# (\S.*)$/;
const REFERENCES = '## Bible References:';
/** Sections after the references: retold stories, and the Strong's numbers that become keys. */
const EXAMPLES = '## Examples from the Bible stories:';
const DATA = '## Word Data:';
const LINK = /\[([^\]]*)\]\(\.\.\/((?:kt|names|other)\/[a-z0-9_-]+)\.md\)/g;
const LINKED =
  /^\* \[(?:[1-3]? ?[A-Z][A-Za-z ]+ )?(\d+):(\d+)(?:-(\d+))?\]\(rc:\/\/en\/tn\/help\/([a-z0-9]{3})\/(\d+)\/(\d+)\)$/;
/** Book codes of the links, in canonical order. */
const BOOKS = new Map(
  'gen exo lev num deu jos jdg rut 1sa 2sa 1ki 2ki 1ch 2ch ezr neh est job psa pro ecc sng isa jer lam ezk dan hos jol amo oba jon mic nam hab zep hag zec mal mat mrk luk jhn act rom 1co 2co gal eph php col 1th 2th 1ti 2ti tit phm heb jas 1pe 2pe 1jn 2jn 3jn jud rev'
    .split(' ')
    .map((code, i) => [code, READER_BOOKS[i]] as const),
);

interface Word extends Element {
  /** `<group>/<file name>`, the provider's identifier. */
  slug: string;
  title: string;
  body: string;
  references: string[];
  /** The Strong's numbers with the provider's Greek extension digit. */
  numbers: string[];
  slugs: ReadonlySet<string>;
}

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

/** The lines of a section up to the next one; the sections come in a fixed order. */
function section(lines: readonly string[], heading: string): string[] {
  const start = lines.indexOf(heading);
  if (start < 0) return [];
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? undefined : end).filter(Boolean);
}

function readWord(
  slug: string,
  source: string,
  slugs: ReadonlySet<string>,
): Word {
  const lines = source.split('\n').map(line => line.trimEnd());
  const title = HEADING.exec(lines[0]);
  const end = lines.indexOf(REFERENCES);
  const after = lines.slice(end + 1).filter(line => line.startsWith('## '));
  if (
    !title ||
    end < 0 ||
    !lines.slice(1, end).includes('## Definition:') ||
    after.some(line => line !== EXAMPLES && line !== DATA)
  )
    throw spec('Word outside the declared layout', slug, 'title or sections');
  return {
    object: slug.split('/')[0],
    at: slug,
    slug,
    title: title[1],
    body: lines.slice(1, end).join('\n').trim(),
    references: section(lines, REFERENCES),
    numbers:
      section(lines, DATA)
        .join(' ')
        .match(/\b(?:H\d{4}|G\d{5})\b/g) ?? [],
    slugs,
  };
}

function read(name: string, archive: Uint8Array): Word[] {
  const files = new Map<string, () => Uint8Array>();
  for (const [member, data] of zipMembers(archive, name)) {
    const match = FILE.exec(member);
    if (match) files.set(match[1], data);
    else if (/^en_tw\/bible\/(?!config\.yaml$).*[^/]$/.test(member))
      throw spec('Unknown file in the archive', name, member);
  }
  if (!files.size) throw spec('Archive has no words', name, 'en_tw/bible');
  const slugs = new Set(files.keys());
  return [...files]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([slug, data]) => readWord(slug, text(data()), slugs));
}

/** A reference line; without an exact verse link only its text is kept. */
function reference(line: string, at: string): Rec {
  const s = line.replace(/^\* /, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const match = LINKED.exec(line);
  const book = BOOKS.get(match?.[4] ?? '');
  if (!match || !book) return {s};
  const [, chapter, verse, last, , linkChapter, linkVerse] = match;
  const verses = NRSVA[book]?.find(([c]) => c === chapter)?.[1];
  if (
    Number(linkChapter) !== Number(chapter) ||
    Number(linkVerse) !== Number(verse) ||
    !verses?.includes(verse) ||
    (last && !verses.includes(last))
  )
    throw spec('Reference differs from its link or the verse list', at, line);
  const from = `${book}.${chapter}.${verse}`;
  return {s, n: last ? [from, `${book}.${chapter}.${last}`] : from};
}

/** The terms of a title; a qualified one, `Joseph (OT)`, also without its qualifier. */
const terms = (title: string) =>
  title
    .toLowerCase()
    .split(',')
    .map(term => term.trim())
    .flatMap(term => [term, term.replace(/ \(.*\)$/, '')]);

function article(word: Word): Rec {
  return compact({
    id: `note:${word.slug}`,
    k: [
      ...new Set([
        ...word.numbers.map(number => `strong:${number.slice(0, 5)}`),
        ...terms(word.title).map(term => `subj:${term}`),
      ]),
    ],
    h: word.title,
    b: word.body.replace(LINK, (link, shown: string, slug: string) =>
      word.slugs.has(slug) ? `${shown} [[note:${slug}]]` : link,
    ),
    refs: word.references.map(line => reference(line, word.at)),
    by: 'uW',
  });
}

/** The stored body when it gives every supplied piece and link in order, otherwise the supplied one. */
function suppliedBody(word: Word, stored: unknown): unknown {
  let rest = String(stored);
  for (const piece of word.body.split(/(\[[^\]]*\]\([^)]*\))/)) {
    const link = /^\[(.*)\]\(\.\.\/(.*)\.md\)$/s.exec(piece);
    const expected =
      link && word.slugs.has(link[2])
        ? `${link[1]} [[note:${link[2]}]]`
        : piece;
    if (!rest.startsWith(expected)) return word.body;
    rest = rest.slice(expected.length);
  }
  return rest ? word.body : stored;
}

/** Whether the stored references give the supplied lines, by their text and first verse. */
function sameReferences(word: Word, refs: unknown): boolean {
  const stored = Array.isArray(refs) ? (refs as Rec[]) : [];
  return (
    stored.length === word.references.length &&
    stored.every(({s, n}, i) => {
      const line = word.references[i];
      const [shown] = /\[([^\]]*)\]/.exec(line)?.slice(1) ?? [line];
      const link = /\/([a-z0-9]{3})\/(\d+)\/(\d+)\)$/.exec(line);
      const book = BOOKS.get(link?.[1] ?? '');
      if (n === undefined)
        return (!link || !book) && String(s).startsWith(shown);
      const [from, to = from] = [n].flat().map(String);
      const end = to === from ? '' : `-${to.slice(to.lastIndexOf('.') + 1)}`;
      return (
        s === shown &&
        from === `${book}.${Number(link?.[2])}.${Number(link?.[3])}` &&
        shown.endsWith(from.split('.').slice(1).join(':') + end)
      );
    })
  );
}

const key = (row: Element) => articleKey('uw-tw', row.object);

export const adapter: Adapter = {
  read: inputs => [...inputs].flatMap(([name, bytes]) => read(name, bytes)),
  map: elements =>
    [...groupObjects(elements as Word[], key)].map(
      ([object, rows]): Mapped => ({
        key: object,
        records: rows.map(row => ({form: 'article', record: article(row)})),
      }),
    ),
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Word[], key),
      stored,
      (row, record, items) => {
        const keys = new Set<string>();
        for (const number of row.numbers)
          keys.add('strong:' + /^[HG]\d{4}/.exec(number)![0]);
        for (const term of row.title.toLowerCase().split(/, */))
          for (const name of [term.trim(), term.split(' (')[0].trim()])
            keys.add('subj:' + name);
        compareFields(
          record,
          fieldsWithPreserved(
            record,
            [
              ['id', `note:${row.slug}`],
              ['k', [...keys]],
              ['h', row.title],
              ['b', suppliedBody(row, record.b)],
              [
                'refs',
                sameReferences(row, record.refs) ? record.refs : row.references,
              ],
              ['by', 'uW'],
            ],
            options?.preserved,
            'by',
          ),
          row.at,
          items,
        );
      },
    ),
};
