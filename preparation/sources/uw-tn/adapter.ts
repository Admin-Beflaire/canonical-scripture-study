/** Translation Notes adapter: see spec.md in this directory. */
import {articleKey} from '@css/contracts/src/data/index.ts';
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

const HEADER = 'Reference\tID\tTags\tSupportReference\tQuote\tOccurrence\tNote';
/** Input file → OSIS book of its notes. */
const BOOKS: Record<string, string> = {
  'tn_GEN.tsv': 'Gen',
  'tn_JHN.tsv': 'John',
};
const REFERENCE =
  /^(?:front:intro|(\d{1,3}):(?:intro|(\d{1,3})(?:-(\d{1,3}))?))$/;
const SUPPORT = /^rc:\/\/\*\/ta\/man\/([a-z-]+)\/([a-z0-9-]+)$/;

interface Row extends Element {
  book: string;
  cells: string[];
}

function read(inputs: ReadonlyMap<string, Uint8Array>): Row[] {
  const rows: Row[] = [];
  for (const [name, bytes] of inputs) {
    const book = BOOKS[name];
    const lines = text(bytes)
      .replace(/^\uFEFF/, '')
      .split('\n')
      .map(line => line.replace(/\r$/, ''));
    if (!book || lines[0] !== HEADER)
      throw new OpError(
        'spec',
        'Input is not a declared Translation Notes file',
        [{at: `${name}:1`, detail: 'file name or header'}],
      );
    for (const [i, line] of lines.slice(1).entries()) {
      if (!line) continue;
      const at = `${name}:${i + 2}`;
      const cells = line.split('\t');
      const match = REFERENCE.exec(cells[0]);
      if (cells.length !== 7 || !match || !cells[1] || !cells[6])
        throw new OpError('spec', 'Note row outside the declared layout', [
          {at, detail: 'columns, reference, ID or note'},
        ]);
      rows.push({object: `${book}.${match[1] ?? '0'}`, at, book, cells});
    }
  }
  return rows;
}

/** The verses of a book or chapter in the NRSVA list, as a reference range. */
function span(book: string, chapter?: string): [string, string] | undefined {
  const chapters = (NRSVA[book] ?? []).filter(
    ([c]) => chapter === undefined || c === chapter,
  );
  if (!chapters.length) return undefined;
  const [first, last] = [chapters[0], chapters[chapters.length - 1]];
  return [
    `${book}.${first[0]}.${first[1][0]}`,
    `${book}.${last[0]}.${last[1][last[1].length - 1]}`,
  ];
}

/** `front:intro` covers the book, `<c>:intro` its chapter, `<c>:<v>[-<v>]` its verses. */
function passage(row: Row): Rec {
  const supplied = row.cells[0];
  const [, chapter, from, to] = REFERENCE.exec(supplied)!;
  const s = `${row.book} ${supplied}`;
  if (from)
    return {
      s,
      n: to
        ? [`${row.book}.${chapter}.${from}`, `${row.book}.${chapter}.${to}`]
        : `${row.book}.${chapter}.${from}`,
    };
  const range = span(row.book, chapter);
  if (!range)
    throw new OpError(
      'spec',
      'Introduction to a chapter outside the verse list',
      [{at: row.at, detail: supplied}],
    );
  return {s, n: range};
}

/** `\n` in a note is the file's escaped line break; `\\` stays as supplied. */
const lines = (note: string) => note.replace(/(?<!\\)\\n/g, '\n');

function article(row: Row): Rec {
  const [, id, tags, support, quote, occurrence, note] = row.cells;
  const topic = SUPPORT.exec(support);
  if (support && !topic)
    throw new OpError('spec', 'Support reference outside the declared form', [
      {at: row.at, detail: 'SupportReference'},
    ]);
  return compact({
    id: `note:${row.book}.${id}`,
    k: topic ? [`subj:${topic[1]}/${topic[2]}`] : undefined,
    p: [passage(row)],
    h: quote || undefined,
    b: lines(note),
    by: 'uW',
    occ: occurrence,
    tags: tags || undefined,
  });
}

function map(elements: readonly Element[]): Mapped[] {
  const parts = new Map<string, Mapped>();
  const seen = new Set<string>();
  for (const row of elements as Row[]) {
    const record = article(row);
    if (seen.has(String(record.id)))
      throw new OpError('spec', 'Duplicate note ID', [
        {at: row.at, detail: String(record.id)},
      ]);
    seen.add(String(record.id));
    if (!parts.has(row.object))
      parts.set(row.object, {
        key: articleKey('uw-tn', row.object),
        records: [],
      });
    parts.get(row.object)!.records.push({form: 'article', record});
  }
  return [...parts.values()];
}

export const adapter: Adapter = {
  read,
  map,
  check(elements, stored, options) {
    return compareObjects(
      groupObjects(elements as Row[], row => articleKey('uw-tn', row.object)),
      stored,
      (row, record, items) => {
        const [, id, tags, support, quote, occurrence, note] = row.cells;
        const topic = SUPPORT.exec(support);
        if (support && !topic)
          throw new OpError('spec', 'Invalid SupportReference', [
            {at: row.at, detail: 'SupportReference'},
          ]);
        compareFields(
          record,
          fieldsWithPreserved(
            record,
            [
              ['id', `note:${row.book}.${id}`],
              ['k', topic ? [`subj:${topic[1]}/${topic[2]}`] : undefined],
              ['p', [passage(row)]],
              ['h', quote],
              ['b', lines(note)],
              ['by', 'uW'],
              ['occ', occurrence],
              ['tags', tags],
            ],
            options?.preserved,
            'by',
          ),
          row.at,
          items,
        );
      },
    );
  },
};
