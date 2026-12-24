/** CATSS Parallel adapter: see spec.md in this directory. */
import {compareLabels, relationKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import type {Item} from '../../src/errors.ts';
import {FILES, GREEK} from './files.ts';
import type {ParallelFile} from './files.ts';
import {readParallel} from './reader.ts';
import type {Passage, Row} from './reader.ts';
import {greek, greekSupplied, hebrew, hebrewSupplied} from './script.ts';

const ID = 'catss';

interface Endpoint {
  s: string;
  n: string;
}

/** The word groups that align one Hebrew verse with one Greek verse. */
interface Relation extends Element {
  id: string;
  a: Endpoint;
  b: Endpoint;
  rows: Row[];
}

const NOTATION = /\{[^}]*\}?|<[^>]*>?|\[[^\]]*\]*/g;
/** Verse numbers outside braces: `[48]`, `[33.1]`, `[2.35c,5.14a]`; in 1 Esdras `[cc35.1]`. */
const NUMBERS =
  /(?<!\[)\[([a-z]*) ?((?:\d+[.:] ?)?\d+[a-z]*(?:,(?:\d+[.:])?\d+[a-z]*)*)(?:\](?!\])|$)/g;
const HEBREW_OF_ESDRAS: Record<string, string> = {
  cc: '2Chr',
  e: 'Ezra',
  ne: 'Neh',
};

/** 1 Esdras also writes its Hebrew verses as `[e2 10]` and `[cc.35.27]`. */
const ESDRAS_SPELLING = /\[(cc|e|ne)[. ]?(\d+)[. ](\d+)\]/g;
const spelled = (cell: string) => cell.replace(ESDRAS_SPELLING, '[$1$2.$3]');

interface Reference {
  supplied: string;
  book: string;
  chapter?: number;
  verse: number;
}

/**
 * The number after a quoted doublet, `X {d} {...Y} [18]` or `{...Y} [18] {d} X`,
 * tells where Y stands, unless other rows of the verse have the same number.
 */
const QUOTED = /\{\.\.\.[^}]*\}\s*(?:\{d\??\}\s*)?\[\d[^\]]*\]?/g;

/** The verses that a Greek cell names for itself. */
function references(cell: string): Reference[] {
  const own = spelled(cell)
    .replace(/\{[^}]*\}?/g, '')
    .trimEnd();
  return [...own.matchAll(NUMBERS)].flatMap(([, book, list]) => {
    let chapter: string | undefined;
    return list.split(',').map(supplied => {
      const found = /^(?:(\d+)[.:] ?)?(\d+)/.exec(supplied)!;
      chapter = found[1] ?? chapter;
      return {
        supplied: `[${book}${supplied}]`,
        book,
        chapter: chapter ? Number(chapter) : undefined,
        verse: Number(found[2]),
      };
    });
  });
}

const hasGreek = (cell: string) => /[A-Z]/.test(cell.replace(NOTATION, ''));

const quotes = (cell: string) =>
  /\{d/.test(cell) && cell.replace(QUOTED, '') !== cell;

/** The verses to which a row of a passage belongs by its own numbers. */
function ownReferences(passage: Passage, {greek: cell}: Row): Reference[] {
  const named = references(cell);
  if (!quotes(cell)) return named;
  const shared = passage.rows.some(
    row =>
      !/\{d/.test(row.greek) &&
      row.hebrew !== '{...}' &&
      hasGreek(row.greek) &&
      references(row.greek).some(
        ({supplied}) => supplied === named[0]?.supplied,
      ),
  );
  return shared ? named : references(cell.replace(QUOTED, ''));
}

type Side = Endpoint[] | undefined;

/** 1 Esdras is headed by the Greek verse, and its rows name the Hebrew one. */
const isEsdras = (file: ParallelFile) => file.greek === '1Esd';

const greekLabel = (file: ParallelFile, chapter: number, verse: number) =>
  `lxx:${file.greek}.${chapter}${file.suffix ?? ''}.${verse}`;

/** The Greek verse that files.ts gives for a row. */
function corrected(file: ParallelFile, row: Row): string | undefined {
  const place = GREEK[file.name]?.find(
    ([from, to]) => row.line >= from && row.line <= to,
  )?.[2];
  if (!place) return undefined;
  const [chapter, verse] = place.split(':').map(Number);
  return greekLabel(file, chapter, verse);
}

/** The Greek verses of a row in a Hebrew verse; none where it has no Greek of its own. */
function greekSide(file: ParallelFile, passage: Passage, row: Row): Side {
  const label = (chapter: number, verse: number) =>
    greekLabel(file, chapter, verse);
  if (!hasGreek(row.greek)) return undefined;
  const own = file.greekChapter?.(passage.chapter) ?? passage.chapter;
  const named = ownReferences(passage, row);
  const place = corrected(file, row);
  if (place) return [{s: named[0]?.supplied ?? passage.heading, n: place}];
  if (named.length)
    return named.map(({supplied, chapter, verse}) => ({
      s: supplied,
      n: label(
        chapter === undefined ? own : (file.greekChapter?.(chapter) ?? chapter),
        verse,
      ),
    }));
  return [{s: passage.heading, n: label(own, passage.verse)}];
}

/** The Hebrew verses of a row in 1 Esdras, whose headings are Greek. */
const hebrewSide = (row: Row): Side => {
  const named = references(row.greek).filter(({book}) => book);
  return named.length
    ? named.map(({supplied, book, chapter, verse}) => ({
        s: supplied,
        n: `${HEBREW_OF_ESDRAS[book]}.${chapter}.${verse}`,
      }))
    : undefined;
};

/** Rows without a verse of their own go with the row before them, or else the one after. */
function nearest(sides: readonly Side[]): Side[] {
  const result = [...sides];
  for (let i = 1; i < result.length; i++) result[i] ??= result[i - 1];
  for (let i = result.length - 2; i >= 0; i--) result[i] ??= result[i + 1];
  return result;
}

const bookOf = (label: string) =>
  label.slice(label.indexOf(':') + 1).split('.')[0];

/** The two ends of each relation to which a row belongs. */
function ends(
  file: ParallelFile,
  passage: Passage,
  row: Row,
  side: Side,
): Pick<Relation, 'id' | 'a' | 'b'>[] {
  const {heading: s, chapter, verse} = passage;
  if (!file.hebrew || chapter === 0) {
    const supplied = `lxx:${file.greek}.${chapter}.${verse}`;
    const own = {s, n: corrected(file, row) ?? supplied};
    if (!side)
      return isEsdras(file)
        ? [{id: `--+~${own.n}`, a: {s: '--+', n: own.n}, b: own}]
        : [{id: `${supplied}~---`, a: own, b: {s: '---', n: own.n}}];
    return side.map(other => ({
      id: `${other.n}~${isEsdras(file) ? own.n : other.n}`,
      a: isEsdras(file) ? other : {s, n: other.n},
      b: isEsdras(file) ? own : other,
    }));
  }
  const a = {s, n: `${file.hebrew}.${chapter}.${verse}`};
  if (!side) return [{id: `${a.n}~---`, a, b: {s: '---', n: a.n}}];
  return side.map(b => ({id: `${a.n}~${b.n}`, a, b}));
}

function relations(file: ParallelFile, passage: Passage): Relation[] {
  const sides = nearest(
    passage.rows.map(row =>
      isEsdras(file) ? hebrewSide(row) : greekSide(file, passage, row),
    ),
  );
  const result = new Map<string, Relation>();
  passage.rows.forEach((row, i) => {
    for (const {id, a, b} of ends(file, passage, row, sides[i])) {
      const known = result.get(id);
      // A cell may name one verse more than once.
      if (known?.rows.at(-1) === row) continue;
      if (known) known.rows.push(row);
      else
        result.set(id, {
          object: relationKey(ID, bookOf(a.n)),
          at: `${file.name}:${row.line}`,
          id,
          a,
          b,
          rows: [row],
        });
    }
  });
  return [...result.values()];
}

const native = (label: string) => label.slice(label.indexOf(':') + 1);

function read(inputs: ReadonlyMap<string, Uint8Array>): Relation[] {
  const all = new Map<string, Relation>();
  for (const file of FILES) {
    const bytes = inputs.get(file.name);
    if (!bytes) throw new OpError('input', `Missing input ${file.name}`);
    for (const passage of readParallel(file, bytes))
      for (const relation of relations(file, passage)) {
        const known = all.get(relation.id);
        if (known) known.rows.push(...relation.rows);
        else all.set(relation.id, relation);
      }
  }
  return [...all.values()].sort((x, y) =>
    compareLabels(native(x.a.n), native(y.a.n)),
  );
}

/**
 * A cell without its verse number where that only repeats a verse of the
 * record; a number with a letter, and one of several, says more and stays.
 */
function ownCell(row: Row): string {
  const named = references(row.greek);
  const [supplied, another] = new Set(named.map(one => one.supplied));
  if (!supplied || another || quotes(row.greek)) return row.greek;
  if (/[a-z]\]$/.test(supplied)) return row.greek;
  return spelled(row.greek).replace(NUMBERS, '').replace(/\s+/g, ' ').trim();
}

function map(elements: readonly Element[]): Mapped[] {
  return [
    ...groupObjects(elements as Relation[], relation => relation.object),
  ].map(([key, group]) => ({
    key,
    records: group.map(relation => ({
      form: 'relation' as const,
      record: {
        id: relation.id,
        a: relation.a,
        b: relation.b,
        ev: relation.rows.map(row => [hebrew(row.hebrew), greek(ownCell(row))]),
        by: 'CATSS',
      },
    })),
  }));
}

/** The stored pairs converted back, compared with the supplied cells. */
function checkPairs(relation: Relation, stored: unknown, items: Item[]): void {
  const pairs = Array.isArray(stored) ? (stored as unknown[][]) : [];
  if (pairs.length !== relation.rows.length)
    items.push({
      at: relation.at,
      detail: `${pairs.length} pairs stored, ${relation.rows.length} supplied`,
    });
  for (const [i, row] of relation.rows.entries()) {
    const pair = pairs[i];
    if (!pair) continue;
    if (
      pair.length !== 2 ||
      hebrewSupplied(String(pair[0])) !== row.hebrew ||
      greekSupplied(String(pair[1])) !== ownCell(row)
    )
      items.push({
        at: `${relation.at.split(':')[0]}:${row.line}`,
        detail: 'ev: stored pair differs from the source',
      });
  }
}

export const adapter: Adapter = {
  read,
  map,
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Relation[], relation => relation.object),
      stored,
      (relation, record, items) => {
        checkPairs(relation, record.ev, items);
        compareFields(
          record,
          fieldsWithPreserved(
            record,
            [
              ['id', relation.id],
              ['a', relation.a],
              ['b', relation.b],
              ['ev', record.ev],
              ['by', 'CATSS'],
            ],
            options?.preserved,
            'by',
          ),
          relation.at,
          items,
        );
      },
    ),
};
