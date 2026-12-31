/**
 * Reader and mapping of STEP's Extended Strong's lexicons (TBESH, TBESG, TFLSJ):
 * one element per entry row after the declared eight-column header, one
 * article per native dStrong, parted by the thousands of the Strong's number.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../checks/compare.ts';
import {text} from '../common/keys.ts';
import {compact} from '../common/text.ts';

const STRONG = /^[HG]\d{4,5}[A-Za-z]?$/;
const DSTRONG = /^([HG]\d{4,5}[A-Za-z]?)\s*=?\s*(.*)$/;

export interface Entry extends Element {
  cells: string[];
}

export interface Lexicon {
  /** The complete eight-column header row. */
  header: string;
  /** Whether the one-word gloss is kept; the article then speaks for itself. */
  gloss?: boolean;
  /** Text without content, removed from the eighth column; `null` omits the column. */
  inert?: string | null;
  /** Repairs the text of the eighth column. */
  repair?: (body: string) => string;
  /** Articles left out, by identifier: why, where to look, and the part that stays. */
  leftOut?: Readonly<Record<string, LeftOut>>;
}

export interface LeftOut {
  why: string;
  keep?: string;
}

/** Why the text of another word is left out, and where the right one stands. */
export const otherWord = (word: string, see: string): LeftOut => ({
  why: `The file gives here the article of another word, ${word}; it is left out. ${see}`,
});

function readLexicon(header: string, name: string, bytes: Uint8Array): Entry[] {
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map(line => line.replace(/\r$/, ''));
  const start = lines.findIndex(line => line.trimEnd() === header);
  if (
    start < 0 ||
    lines.slice(0, start).some(line => STRONG.test(line.split('\t')[0]))
  )
    throw new OpError('spec', 'Lexicon has no declared eight-column header', [
      {at: name, detail: header.split('\t')[0]},
    ]);
  const entries: Entry[] = [];
  for (const [i, line] of lines.slice(start + 1).entries()) {
    if (!line.trim() || /^=+$/.test(line)) continue;
    const cells = line.split('\t');
    const at = `${name}:${start + i + 2}`;
    if (cells.length !== 8 || !STRONG.test(cells[0]) || !DSTRONG.test(cells[1]))
      throw new OpError('spec', 'Lexicon row outside the declared layout', [
        {at, detail: 'column count or Strong number'},
      ]);
    entries.push({object: `${cells[0][0]}${cells[0][1]}`, at, cells});
  }
  return entries;
}

const same = (body: string) => body;

/** One article from an entry row. */
function article(entry: Entry, lexicon: Lexicon): Rec {
  const {inert, gloss: kept, repair = same, leftOut = {}} = lexicon;
  const [eStrong, dField, uStrong, form, translit, morph, gloss, definition] =
    entry.cells;
  const [, dStrong, relation] = DSTRONG.exec(dField.trim())!;
  const left = leftOut[dStrong];
  const keys = [eStrong, uStrong.trim()]
    .filter(key => STRONG.test(key) && key !== dStrong)
    .map(key => `strong:${key}`);
  return compact({
    id: `strong:${dStrong}`,
    k: [
      ...new Set([...keys, ...(form.trim() ? [`lemma:${form.trim()}`] : [])]),
    ],
    h: form,
    b: left
      ? left.keep
      : inert === null
        ? undefined
        : repair(
            (inert ? definition.replaceAll(inert, '') : definition).trim(),
          ),
    n: left && [{t: 'ed', b: left.why, by: 'CSS'}],
    by: 'STEP',
    rel: relation,
    u: STRONG.test(uStrong.trim()) ? undefined : uStrong,
    tr: translit,
    morph,
    gloss: kept === false ? undefined : gloss,
  });
}

/** The fields a stored article must have, read from its row anew. */
function expected(
  row: Entry,
  {inert, gloss: kept, repair = same, leftOut = {}}: Lexicon,
): [string, unknown][] {
  const [eStrong, dField, uStrong, form, translit, morph, gloss, definition] =
    row.cells;
  const [, dStrong, relation] = DSTRONG.exec(dField.trim())!;
  const keys = new Set(
    [eStrong, uStrong.trim()]
      .filter(key => STRONG.test(key) && key !== dStrong)
      .map(key => `strong:${key}`),
  );
  if (form.trim()) keys.add(`lemma:${form.trim()}`);
  const supplied = definition.trim();
  const body = repair(inert ? supplied.split(inert).join('') : supplied);
  const left = leftOut[dStrong];
  return [
    ['id', `strong:${dStrong}`],
    ['k', [...keys]],
    ['h', form],
    ['b', left ? left.keep : inert === null ? undefined : body],
    ['n', left ? [{t: 'ed', b: left.why, by: 'CSS'}] : undefined],
    ['by', 'STEP'],
    ['rel', relation],
    ['u', STRONG.test(uStrong.trim()) ? undefined : uStrong],
    ['tr', translit],
    ['morph', morph],
    ['gloss', kept === false ? undefined : gloss],
  ];
}

export function lexiconAdapter(id: string, lexicon: Lexicon): Adapter {
  const {header} = lexicon;
  const map = (elements: readonly Element[]): Mapped[] => {
    const parts = new Map<string, Mapped>();
    const seen = new Set<string>();
    for (const entry of elements as Entry[]) {
      const record = article(entry, lexicon);
      if (seen.has(String(record.id)))
        throw new OpError('spec', 'Duplicate native entry', [
          {at: entry.at, detail: String(record.id)},
        ]);
      seen.add(String(record.id));
      if (!parts.has(entry.object))
        parts.set(entry.object, {
          key: articleKey(id, entry.object),
          records: [],
        });
      parts.get(entry.object)!.records.push({form: 'article', record});
    }
    return [...parts.values()];
  };
  return {
    read: inputs =>
      [...inputs].flatMap(([name, bytes]) => readLexicon(header, name, bytes)),
    map,
    check: (elements, stored, options) =>
      compareObjects(
        groupObjects(elements as Entry[], row => articleKey(id, row.object)),
        stored,
        (row, record, items) =>
          compareFields(
            record,
            fieldsWithPreserved(
              record,
              expected(row, lexicon),
              options?.preserved,
              'by',
            ),
            row.at,
            items,
          ),
      ),
  };
}
