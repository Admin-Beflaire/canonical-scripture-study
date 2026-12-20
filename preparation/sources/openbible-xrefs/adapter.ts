/** OpenBible.info cross references adapter: see spec.md in this directory. */
import {
  compareLabels,
  parseLabel,
  relationKey,
} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import {text} from '../../src/common/keys.ts';
import {zipMember} from '../../src/readers/zip.ts';

const MEMBER = 'cross_references.txt';
const HEADER = 'From Verse\tTo Verse\tVotes';

interface Pair extends Element {
  from: string;
  to: string;
  votes: number;
}

/** `Gen.1.1` or `Col.1.16-Col.1.17` → a reference in the source's scheme. */
function reference(supplied: string, at: string) {
  const ends = supplied.split('-');
  try {
    ends.forEach(label => {
      if (parseLabel(label).verse === undefined) throw new Error('chapter');
    });
  } catch {
    throw new OpError('spec', 'Reference outside the declared form', [
      {at, detail: supplied},
    ]);
  }
  if (ends.length > 2)
    throw new OpError('spec', 'Reference outside the declared form', [
      {at, detail: supplied},
    ]);
  return {s: supplied, n: ends.length === 1 ? ends[0] : [ends[0], ends[1]]};
}

function read(inputs: ReadonlyMap<string, Uint8Array>): Pair[] {
  const pairs: Pair[] = [];
  for (const [name, bytes] of inputs) {
    const lines = text(zipMember(bytes, MEMBER))
      .split('\n')
      .map(line => line.replace(/\r$/, ''));
    const header = lines[0].replace(/^\uFEFF/, '').trimEnd();
    if (
      header !== HEADER &&
      !/^From Verse\tTo Verse\tVotes\t#www\.openbible\.info CC-BY \d{4}-\d{2}-\d{2}$/.test(
        header,
      )
    )
      throw new OpError('spec', 'Cross references lack the declared header', [
        {at: `${name}:1`, detail: 'header'},
      ]);
    for (const [i, line] of lines.slice(1).entries()) {
      if (!line) continue;
      const at = `${name}/${MEMBER}:${i + 2}`;
      const [from, to, votes, ...rest] = line.split('\t');
      if (!to || !/^-?\d+$/.test(votes ?? '') || rest.length)
        throw new OpError(
          'spec',
          'Cross-reference row outside the declared layout',
          [{at, detail: 'columns'}],
        );
      pairs.push({
        object: from.split('.')[0],
        at,
        from,
        to,
        votes: Number(votes),
      });
    }
  }
  return pairs;
}

function map(elements: readonly Element[]): Mapped[] {
  const parts = new Map<string, {record: Rec; first: string}[]>();
  const seen = new Set<string>();
  for (const pair of elements as Pair[]) {
    const a = reference(pair.from, pair.at);
    const id = `${pair.from}~${pair.to}`;
    if (seen.has(id))
      throw new OpError('spec', 'Duplicate cross-reference pair', [
        {at: pair.at, detail: id},
      ]);
    seen.add(id);
    const record = {
      id,
      a,
      b: reference(pair.to, pair.at),
      by: 'OB',
      votes: pair.votes,
    };
    if (!parts.has(pair.object)) parts.set(pair.object, []);
    parts
      .get(pair.object)!
      .push({record, first: Array.isArray(a.n) ? a.n[0] : a.n});
  }
  return [...parts].map(([part, records]) => ({
    key: relationKey('openbible-xrefs', part),
    records: records
      .map((item, i) => ({...item, i}))
      .sort((x, y) => compareLabels(x.first, y.first) || x.i - y.i)
      .map(({record}) => ({form: 'relation' as const, record})),
  }));
}

export const adapter: Adapter = {
  read,
  map,
  check(elements, stored, options) {
    const objects = groupObjects(elements as Pair[], row =>
      relationKey('openbible-xrefs', row.object),
    );
    for (const rows of objects.values())
      rows.sort((a, b) =>
        compareLabels(a.from.split('-')[0], b.from.split('-')[0]),
      );
    return compareObjects(objects, stored, (row, record, items) => {
      compareFields(
        record,
        fieldsWithPreserved(
          record,
          [
            ['id', `${row.from}~${row.to}`],
            ['a', reference(row.from, row.at)],
            ['b', reference(row.to, row.at)],
            ['by', 'OB'],
            ['votes', row.votes],
          ],
          options?.preserved,
          'by',
        ),
        row.at,
        items,
      );
    });
  },
};
