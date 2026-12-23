/** Bible Quotation Database adapter: see spec.md in this directory. */
import type {Reference} from '@css/contracts/src/data/index.ts';
import {OpError} from '../../src/errors.ts';
import {text} from '../../src/common/keys.ts';
import {
  labelText,
  outside,
  pairAdapter,
  verseRange,
} from '../../src/common/pairs.ts';
import type {Pair} from '../../src/common/pairs.ts';

/** The book names of the database. */
const BOOKS: Readonly<Record<string, string>> = {
  Genesis: 'Gen',
  Exodus: 'Exod',
  Leviticus: 'Lev',
  Numbers: 'Num',
  Deuteronomy: 'Deut',
  Joshua: 'Josh',
  Judges: 'Judg',
  '1 Samuel': '1Sam',
  '2 Samuel': '2Sam',
  '1 Kings': '1Kgs',
  '2 Kings': '2Kgs',
  Job: 'Job',
  Psalm: 'Ps',
  Proverbs: 'Prov',
  Ecclesiastes: 'Eccl',
  Isaiah: 'Isa',
  Jeremiah: 'Jer',
  Ezekiel: 'Ezek',
  Daniel: 'Dan',
  Hosea: 'Hos',
  Joel: 'Joel',
  Amos: 'Amos',
  Jonah: 'Jonah',
  Micah: 'Mic',
  Nahum: 'Nah',
  Habakkuk: 'Hab',
  Haggai: 'Hag',
  Zechariah: 'Zech',
  Malachi: 'Mal',
  Matthew: 'Matt',
  Mark: 'Mark',
  Luke: 'Luke',
  John: 'John',
  Acts: 'Acts',
  Romans: 'Rom',
  '1 Corinthians': '1Cor',
  '2 Corinthians': '2Cor',
  Galatians: 'Gal',
  Ephesians: 'Eph',
  Philippians: 'Phil',
  Colossians: 'Col',
  '1 Thessalonians': '1Thess',
  '2 Thessalonians': '2Thess',
  '1 Timothy': '1Tim',
  '2 Timothy': '2Tim',
  Titus: 'Titus',
  Hebrews: 'Heb',
  James: 'Jas',
  '1 Peter': '1Pet',
  '2 Peter': '2Pet',
  Jude: 'Jude',
  Revelation: 'Rev',
};
/** The two lists the database combines, by its `source` value. */
const LISTS: Readonly<Record<string, string>> = {
  'bible-researcher.com': 'bible-researcher',
  'kalvesmaki.com': 'kalvesmaki',
};
const FIELDS = 'scripture_reference quoted_from source';

function reference(s: string, at: string): Reference {
  const [, name, chapter, from, to = from] =
    /^(.+) (\d+):(\d+)(?:-(\d+))?$/.exec(s) ?? [];
  if (!Object.hasOwn(BOOKS, name ?? '')) throw outside(at, s);
  const label = `${BOOKS[name]}.${chapter}.`;
  return {s, n: verseRange(label + from, label + to, at)};
}

function pair(row: Record<string, string>, at: string): Pair {
  if (
    Object.keys(row).join(' ') !== FIELDS ||
    !Object.hasOwn(LISTS, row.source)
  )
    throw new OpError('spec', 'Row outside the declared layout', [
      {at, detail: 'fields'},
    ]);
  const a = reference(row.scripture_reference, at);
  const b = reference(row.quoted_from, at);
  const by = LISTS[row.source];
  return {
    object: labelText(a.n).split('.')[0],
    at,
    // Both lists can have the same pair; each keeps its own record.
    id: `${labelText(a.n)}~${labelText(b.n)}~${by}`,
    a,
    b,
    by,
  };
}

const read = (inputs: ReadonlyMap<string, Uint8Array>) =>
  [...inputs].flatMap(([name, bytes]) =>
    (JSON.parse(text(bytes)) as Record<string, string>[]).map((row, i) =>
      pair(row, `${name}[${i}]`),
    ),
  );

export const adapter = pairAdapter('bible-quotations', read);
