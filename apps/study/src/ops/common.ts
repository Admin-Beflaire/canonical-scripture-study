/** Pieces the evidence tools share: catalogue columns, the `src` entry and plain items. */
import {
  Arr,
  Leaf,
  Obj,
  compareKeys,
  json,
  type Draft,
  type Item,
  type Key,
  type Window,
} from '../envelope.ts';
import {changed, invalid} from '../context.ts';
import {creditOf} from '../credits.ts';
import {SOURCE_RULES, rulesPointer} from '../guidance.ts';
import type {Row} from '../db.ts';
import type {Range, Reader} from '../evidence.ts';

export interface Source {
  no: number;
  id: string;
  kind: string;
  scheme: string;
  /** The catalogue's `cite` JSON as stored. */
  cite: string;
}

export const sourceOf = (row: Row): Source => ({
  no: Number(row.source_no),
  id: String(row.id),
  kind: String(row.kind),
  scheme: String(row.scheme),
  cite: String(row.cite),
});

/** `rules`: the pointer to each named source's own rules, for those that have them. */
export function putRules(draft: Draft, ids: readonly string[]) {
  for (const id of SOURCE_RULES)
    if (ids.includes(id))
      draft.put(
        draft.field('rules', () => new Obj()),
        id,
        json(rulesPointer(id)),
      );
}

/** The source's `credit` field, when it has one. */
export function creditField(id: string, cite: string) {
  const credit = creditOf(id, cite);
  return credit ? [`"credit":${JSON.stringify(credit)}`] : [];
}

/**
 * `kind`, `scheme` and `cite` exactly as the lookup returned them, with the
 * source's credit and the pointer to its rules; of a source the host already
 * has, only `kind` and `scheme`.
 */
export function putSource(draft: Draft, source: Source) {
  putRules(draft, [source.id]);
  draft.introduce(
    () => draft.field('src', () => new Obj()),
    source.id,
    new Leaf(
      `{${[
        `"kind":${JSON.stringify(source.kind)}`,
        `"scheme":${JSON.stringify(source.scheme)}`,
        ...(draft.known.has(source.id)
          ? []
          : [...creditField(source.id, source.cite), `"cite":${source.cite}`]),
      ].join(',')}}`,
    ),
  );
}

/** A root list created in every response, so the tool's field is always present. */
export const list = (draft: Draft, field: string) =>
  draft.field(field, () => new Arr());

/** `missing` and `none` of the window's first response. */
export function absence(
  draft: Draft,
  missing: readonly [string, string][],
  none: readonly string[],
) {
  putRules(draft, none);
  if (none.length) draft.put(draft.root, 'none', json(none));
  if (missing.length) draft.put(draft.root, 'missing', json(missing));
}

/** Items that need no evidence read, from the resume point on. */
export async function* plain(
  items: readonly Item[],
  k: Key | undefined,
  compare: (a: Key, b: Key) => number = compareKeys,
): AsyncGenerator<Item> {
  for (const item of items) if (!k || compare(item.key, k) >= 0) yield item;
}

export interface Addressed {
  key: Key;
  range: Range;
  place: Item['place'];
  /** Sees each record read, before it is placed. */
  read?: (record: Record<string, unknown>) => void;
  /** The form in which the record is given, when not as stored. */
  show?: (record: Record<string, unknown>) => unknown;
}

/**
 * Article or relation records by index address, in window order: a record
 * addressed again in the window is given as its `id` string.
 */
export async function* addressed(
  reader: Reader,
  window: readonly Addressed[],
  k: Key | undefined,
): AsyncGenerator<Item> {
  const seen = new Set<string>();
  let first = true;
  for (const [i, entry] of window.entries()) {
    const {key: object, offset} = entry.range;
    const address = `${object}:${offset}`;
    const repeat = seen.has(address);
    seen.add(address);
    if (k && compareKeys(entry.key, k) < 0) continue;
    const upcoming = window.slice(i + 1).map(e => e.range);
    let loaded = false;
    yield {
      key: entry.key,
      place: entry.place,
      load: async () => {
        const line = await reader.record(entry.range, offset, upcoming, first);
        if (!line) return null;
        if (line.end !== offset + entry.range.length) throw changed('address');
        loaded = true;
        entry.read?.(line.record);
        if (repeat) return JSON.stringify(line.record.id);
        return entry.show ? JSON.stringify(entry.show(line.record)) : line.text;
      },
    };
    if (!loaded) return;
    first = false;
  }
}

/** A resume key's shape: numbers at `numbers`, strings elsewhere. */
export function checkKey(
  k: Key | undefined,
  numbers: readonly boolean[],
): Key | undefined {
  if (
    k &&
    (k.length !== numbers.length ||
      k.some((x, i) => (typeof x === 'number') !== numbers[i]))
  )
    throw invalid('cursor: malformed');
  return k;
}

export const page = (w: unknown) => {
  if (w === undefined) return 0;
  if (!Number.isSafeInteger(w) || (w as number) < 0)
    throw invalid('cursor: malformed');
  return w as number;
};

export type Op<A> = (
  call: import('../context.ts').Call,
  args: A,
  w: unknown,
  k: Key | undefined,
) => Promise<Window>;
