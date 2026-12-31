/** Direct comparisons of supplied values and stored records. */
import type {Element, Rec} from '../context.ts';
import type {Item} from '../errors.ts';

export type Fields = readonly (readonly [string, unknown])[];
export type PreservedFields = ReadonlyMap<Rec, Fields>;

export const omitted = (value: unknown) =>
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && !value.length);

function equal(a: unknown, b: unknown): boolean {
  return (
    a === b ||
    (typeof a === 'object' &&
      typeof b === 'object' &&
      JSON.stringify(a) === JSON.stringify(b))
  );
}

/** Compare field identities, order and values without building or serializing an evidence record. */
export function compareFields(
  actual: Rec,
  fields: Fields,
  at: string,
  items: Item[],
): void {
  const keys = Object.keys(actual);
  let i = 0;
  for (const [field, expected] of fields) {
    if (omitted(expected)) continue;
    if (!equal(actual[field], expected))
      items.push({
        at,
        detail: `${field}: stored value differs from the source`,
      });
    else if (keys[i] !== field)
      items.push({at, detail: `${field}: unexpected field or field order`});
    i++;
  }
  if (keys.length > i) items.push({at, detail: 'Unexpected stored fields'});
}

/** Place verified preserved fields at their normal positions in the record form. */
export function fieldsWithPreserved(
  record: Rec,
  fields: Fields,
  preserved: PreservedFields | undefined,
  before?: string,
): Fields {
  const extra = preserved?.get(record);
  if (!extra) return fields;
  if (before === undefined || before === 'by') {
    // The source's own notes come first, a preserved one after them.
    const notes = fields.findIndex(
      ([key, value]) => key === 'n' && !omitted(value),
    );
    if (notes !== -1) {
      const appended = extra.find(([key]) => key === 'n')?.[1] as
        unknown[] | undefined;
      const supplied = fields[notes][1] as unknown[];
      return [
        ...fields.slice(0, notes),
        ['n', [...supplied, ...(appended ?? [])]],
        ...fields.slice(notes + 1),
        ...extra.filter(([key]) => key !== 'n'),
      ];
    }
  }
  const at =
    before === undefined
      ? fields.length
      : fields.findIndex(([key]) => key === before);
  if (before === 'by') {
    // Article and relation forms put notes before attribution. Enrichments follow source fields.
    return [
      ...fields.slice(0, at),
      ...extra.filter(([k]) => k === 'n'),
      ...fields.slice(at),
      ...extra.filter(([k]) => k === 'e'),
    ];
  }
  return [...fields.slice(0, at), ...extra, ...fields.slice(at)];
}

/** Consume the represented objects and compare each complete ordered record sequence. */
export function compareObjects<T extends Element>(
  supplied: Iterable<readonly [string, readonly T[]]>,
  stored: ReadonlyMap<string, Rec[]>,
  compare: (row: T, record: Rec, items: Item[]) => void,
): Item[] {
  const items: Item[] = [];
  const unmatched = new Set(stored.keys());
  for (const [key, rows] of supplied) {
    const records = stored.get(key);
    unmatched.delete(key);
    if (!records || rows.length !== records.length)
      items.push({
        at: key,
        detail: `${records?.length ?? 0} records stored, ${rows.length} supplied`,
      });
    if (records)
      for (let i = 0; i < Math.min(rows.length, records.length); i++)
        compare(rows[i], records[i], items);
  }
  for (const key of unmatched)
    items.push({at: key, detail: 'Stored object has no supplied records'});
  return items;
}

/** Group source elements into their object sequences, preserving input order. */
export function groupObjects<T extends Element>(
  elements: readonly T[],
  keyOf: (element: T) => string,
): Map<string, T[]> {
  const objects = new Map<string, T[]>();
  for (const row of elements) {
    const key = keyOf(row);
    const rows = objects.get(key);
    if (rows) rows.push(row);
    else objects.set(key, [row]);
  }
  return objects;
}
