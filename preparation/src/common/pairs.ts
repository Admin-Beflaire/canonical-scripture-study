/** Relation sources that supply plain pairs of passages: labels, records and check. */
import {compareLabels, relationKey} from '@css/contracts/src/data/index.ts';
import type {Reference} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../checks/compare.ts';
import {NRSVA} from './nrsva.ts';

/** One supplied pair, as its relation holds it. */
export interface Pair extends Element {
  id: string;
  a: Reference;
  b: Reference;
  by: string;
  /** What kind of relation it is, where the source tells kinds apart. */
  t?: string;
  /** What the pair rests on. */
  ev?: string[][];
  /** Why an endpoint differs from the supplied reference. */
  note?: string;
}

export const outside = (at: string, detail: string) =>
  new OpError('spec', 'Reference outside the declared form', [{at, detail}]);

/** The verse labels of each book in order, made once. */
const verseLabels = new Map(
  Object.entries(NRSVA).map(([book, chapters]) => [
    book,
    chapters.flatMap(([chapter, verses]) =>
      verses.map(verse => `${book}.${chapter}.${verse}`),
    ),
  ]),
);

/** The verses of a label or range in the NRSVA list, with up to `more` verses on both sides. */
export function versesOf(n: Reference['n'], more = 0): string[] {
  const [from, to] = typeof n === 'string' ? [n, n] : n;
  const labels = verseLabels.get(from.split('.')[0]) ?? [];
  const at = [labels.indexOf(from), labels.indexOf(to)];
  if (at.includes(-1)) throw outside(from, 'verse outside the list');
  return labels.slice(Math.max(0, at[0] - more), at[1] + 1 + more);
}

/** A verse or a range of verses that exists in the NRSVA list. */
export function verseRange(
  from: string,
  to: string,
  at: string,
): Reference['n'] {
  const labels = verseLabels.get(from.split('.')[0]) ?? [];
  const [first, last] = [labels.indexOf(from), labels.indexOf(to)];
  if (first < 0 || last < first) throw outside(at, `${from}-${to}`);
  return from === to ? from : [from, to];
}

const first = (n: Reference['n']) => (typeof n === 'string' ? n : n[0]);

/** `Gen.1.1` or `Gen.1.1-Gen.1.2`, for a relation id. */
export const labelText = (n: Reference['n']) =>
  typeof n === 'string' ? n : n.join('-');

const noteOf = ({note}: Pair) =>
  note === undefined ? undefined : [{t: 'ed', b: note, by: 'CSS'}];

/** Parts are the book of `a`, records in the order of its first label, then of the source. */
function parts(id: string, elements: readonly Element[]) {
  const objects = groupObjects(elements as Pair[], pair =>
    relationKey(id, pair.object),
  );
  for (const pairs of objects.values())
    pairs.sort((x, y) => compareLabels(first(x.a.n), first(y.a.n)));
  return objects;
}

/** The adapter of a source whose elements are pairs; `read` refuses other layouts. */
export const pairAdapter = (
  id: string,
  read: (inputs: ReadonlyMap<string, Uint8Array>) => Pair[],
): Adapter => ({
  read,
  map(elements) {
    const seen = new Set<string>();
    for (const pair of elements as Pair[]) {
      if (seen.has(pair.id))
        throw new OpError('spec', 'Duplicate pair', [
          {at: pair.at, detail: pair.id},
        ]);
      seen.add(pair.id);
    }
    return [...parts(id, elements)].map(([key, pairs]) => ({
      key,
      records: pairs.map(pair => {
        const n = noteOf(pair);
        const record: Rec = {
          id: pair.id,
          a: pair.a,
          b: pair.b,
          ...(pair.t && {t: pair.t}),
          ...(pair.ev && {ev: pair.ev}),
          ...(n && {n}),
          by: pair.by,
        };
        return {form: 'relation' as const, record};
      }),
    }));
  },
  check: (elements, stored, options) =>
    compareObjects(parts(id, elements), stored, (pair, record, items) =>
      compareFields(
        record,
        fieldsWithPreserved(
          record,
          [
            ['id', pair.id],
            ['a', pair.a],
            ['b', pair.b],
            ['t', pair.t],
            ['ev', pair.ev],
            ['n', noteOf(pair)],
            ['by', pair.by],
          ],
          options?.preserved,
          pair.note === undefined ? 'by' : undefined,
        ),
        pair.at,
        items,
      ),
    ),
});
