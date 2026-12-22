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
  'tn_EXO.tsv': 'Exod',
  'tn_LEV.tsv': 'Lev',
  'tn_NUM.tsv': 'Num',
  'tn_DEU.tsv': 'Deut',
  'tn_JOS.tsv': 'Josh',
  'tn_JDG.tsv': 'Judg',
  'tn_RUT.tsv': 'Ruth',
  'tn_1SA.tsv': '1Sam',
  'tn_2SA.tsv': '2Sam',
  'tn_1KI.tsv': '1Kgs',
  'tn_2KI.tsv': '2Kgs',
  'tn_2CH.tsv': '2Chr',
  'tn_EZR.tsv': 'Ezra',
  'tn_NEH.tsv': 'Neh',
  'tn_EST.tsv': 'Esth',
  'tn_JOB.tsv': 'Job',
  'tn_PSA.tsv': 'Ps',
  'tn_PRO.tsv': 'Prov',
  'tn_ECC.tsv': 'Eccl',
  'tn_SNG.tsv': 'Song',
  'tn_LAM.tsv': 'Lam',
  'tn_DAN.tsv': 'Dan',
  'tn_HOS.tsv': 'Hos',
  'tn_JOL.tsv': 'Joel',
  'tn_AMO.tsv': 'Amos',
  'tn_OBA.tsv': 'Obad',
  'tn_JON.tsv': 'Jonah',
  'tn_MIC.tsv': 'Mic',
  'tn_NAM.tsv': 'Nah',
  'tn_HAB.tsv': 'Hab',
  'tn_ZEP.tsv': 'Zeph',
  'tn_HAG.tsv': 'Hag',
  'tn_ZEC.tsv': 'Zech',
  'tn_MAL.tsv': 'Mal',
  'tn_MAT.tsv': 'Matt',
  'tn_MRK.tsv': 'Mark',
  'tn_LUK.tsv': 'Luke',
  'tn_JHN.tsv': 'John',
  'tn_ACT.tsv': 'Acts',
  'tn_ROM.tsv': 'Rom',
  'tn_1CO.tsv': '1Cor',
  'tn_2CO.tsv': '2Cor',
  'tn_GAL.tsv': 'Gal',
  'tn_EPH.tsv': 'Eph',
  'tn_PHP.tsv': 'Phil',
  'tn_COL.tsv': 'Col',
  'tn_1TH.tsv': '1Thess',
  'tn_2TH.tsv': '2Thess',
  'tn_1TI.tsv': '1Tim',
  'tn_2TI.tsv': '2Tim',
  'tn_TIT.tsv': 'Titus',
  'tn_PHM.tsv': 'Phlm',
  'tn_HEB.tsv': 'Heb',
  'tn_JAS.tsv': 'Jas',
  'tn_1PE.tsv': '1Pet',
  'tn_2PE.tsv': '2Pet',
  'tn_1JN.tsv': '1John',
  'tn_2JN.tsv': '2John',
  'tn_3JN.tsv': '3John',
  'tn_JUD.tsv': 'Jude',
  'tn_REV.tsv': 'Rev',
};
const REFERENCE =
  /^(?:front:intro|(\d{1,3}):(?:intro|front|\d{1,3}(?:-\d{1,3}|(?:,\d{1,3})+)?))$/;
// The supplied Ps 90 heading is not a reader verse in the approved NRSVA inventory.
const NATIVE_ONLY = 'Ps.90.0';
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
  const start = `${book}.${first[0]}.0` === NATIVE_ONLY ? '0' : first[1][0];
  return [
    `${book}.${first[0]}.${start}`,
    `${book}.${last[0]}.${last[1][last[1].length - 1]}`,
  ];
}

/** The supplied verse list or range; do not broaden a separated list. */
function versePassages(
  book: string,
  chapter: string,
  verse: string,
  s: string,
  labels: string[],
): Rec[] | undefined {
  const ranges: Rec[] = [];
  let previous = -1;
  for (const part of verse.split(',')) {
    const [from, to = from] = part.split('-');
    const start = labels.indexOf(from);
    const end = labels.indexOf(to);
    if (start <= previous || end < start || start < 0) return undefined;
    ranges.push({
      s,
      n:
        from === to
          ? `${book}.${chapter}.${from}`
          : [`${book}.${chapter}.${from}`, `${book}.${chapter}.${to}`],
    });
    previous = end;
  }
  return ranges;
}

/** Preserve the supplied reference and each distinct interval, not a bounding range. */
function passages(row: Row): Rec[] {
  const supplied = row.cells[0];
  const [chapter, verse] = supplied.split(':');
  const s = `${row.book} ${supplied}`;
  if (verse === 'intro') {
    const range = span(row.book, chapter === 'front' ? undefined : chapter);
    if (range) return [{s, n: range}];
  } else {
    const labels = NRSVA[row.book]?.find(([c]) => c === chapter)?.[1];
    const native = `${row.book}.${chapter}.0`;
    if (verse === 'front') {
      if (
        row.book === 'Ps' &&
        (labels?.includes('0') || native === NATIVE_ONLY)
      )
        return [{s, n: native}];
    } else if (labels) {
      const ranges = versePassages(row.book, chapter, verse, s, labels);
      if (ranges) return ranges;
    }
  }
  throw new OpError('spec', 'Note reference outside the declared verse list', [
    {at: row.at, detail: supplied},
  ]);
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
    p: passages(row),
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
              ['p', passages(row)],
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
