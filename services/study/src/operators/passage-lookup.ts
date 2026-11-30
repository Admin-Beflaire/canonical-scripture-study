import {readerOrder} from '../../../../packages/shared/src/reader-order.ts';
import {isObject} from '../read/evidence.ts';
import type {ReaderMappingInput} from '../read/queries.ts';
import type {QueryResult, ReadSession} from '../read/session.ts';
import type {PassageAnnotation} from '../results/batch.ts';

/** Position in a reader passage page: reference position, source, role order (superscription
 *  first), ordinal, mapping ID and span ID, compared in this order. */
export type MappingKey = [number, string, number, number, string, string];
export const mappingKey = (row: Record<string, unknown>): MappingKey => [
  Number(row.position),
  String(row.source_revision_id),
  Number(row.role_order),
  Number(row.ordinal),
  String(row.mapping_id),
  row.span_id == null ? '' : String(row.span_id),
];
const compareKeys = (a: MappingKey, b: MappingKey) => {
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
};

/** Rows of one reader mapping page; `notes` holds the notes of spans a lookup row answered. */
export interface MappingPage {
  rows: Record<string, unknown>[];
  more: boolean;
  /** Mapped span IDs answered from a prepared passage lookup. */
  looked: Set<string>;
  notes: Map<string, PassageAnnotation[]>;
}

type Reference = ReaderMappingInput['references'][number];
const PAGE = 20; // the reader_mappings page size

interface Looked {
  rows: Record<string, unknown>[];
  answered: Map<number, Set<string>>;
  notes: Map<string, PassageAnnotation[]>;
}

/** The prepared lookup rows (P13) for the page's verses, in the mapping-row shape: a composite
 *  target once, as its mapped span, with the recorded mapping ID and evidence, and the notes
 *  the rows name. Only rows of outputs the current release selects are used. */
async function lookupRows(
  session: ReadSession,
  window: Reference[],
  first: number,
  sources: string[] | null,
): Promise<Looked | null> {
  const empty: Looked = {rows: [], answered: new Map(), notes: new Map()};
  const positions = new Map<number, number[]>();
  window.forEach((reference, at) => {
    const order = readerOrder(reference.ref)!;
    positions.set(order, [...(positions.get(order) ?? []), first + at]);
  });
  const orders = [...positions.keys()].sort((a, b) => a - b);
  if (!orders.length || !session.release.lookups) return empty;
  // Keys kept across releases are only confirmed; the rest are read in the same call. A page
  // this release already read whole needs no call.
  const held = orders
    .flatMap(order => session.heldKeys('lookup_rows', order) as LookupKey[])
    .slice(0, 100);
  const found =
    session.cached('lookup_rows', {orders, sources, held: []}) ??
    (await session.queryIfAvailable('lookup_rows', {orders, sources, held}));
  return found === null ? null : grouped(keptRows(session, found), positions);
}

type LookupKey = [string, number];

/** The page's lookup rows: kept rows for confirmed keys, read rows for the others (then kept).
 *  Past the row limit only keys before the last row's key are complete; a key not returned
 *  leaves its verse to the checked mapping. */
function keptRows(
  session: ReadSession,
  found: QueryResult,
): Record<string, unknown>[] {
  const byKey = new Map<
    string,
    {key: LookupKey; rows: Record<string, unknown>[]}
  >();
  for (const row of found.rows) {
    const key: LookupKey = [String(row.output_id), Number(row.reader_order)];
    const id = JSON.stringify(key);
    const entry = byKey.get(id) ?? {key, rows: []};
    if (row.held !== 1) entry.rows.push(row);
    byKey.set(id, entry);
  }
  const last = found.rows.at(-1);
  if (found.more && last)
    byKey.delete(
      JSON.stringify([String(last.output_id), Number(last.reader_order)]),
    );
  const rows: Record<string, unknown>[] = [];
  for (const {key, rows: read} of byKey.values()) {
    if (read.length) {
      session.keepRows('lookup_rows', key[1], key, read);
      rows.push(...read);
    } else rows.push(...(session.heldRows('lookup_rows', key) ?? []));
  }
  return rows;
}

function grouped(
  rows: Record<string, unknown>[],
  positions: Map<number, number[]>,
): Looked {
  const answered = new Map<number, Set<string>>();
  for (const row of rows)
    if (row.role === 'numbered_text')
      for (const position of positions.get(Number(row.reader_order)) ?? [])
        answered.set(
          position,
          new Set([
            ...(answered.get(position) ?? []),
            String(row.source_revision_id),
          ]),
        );
  // Only a verse and source the lookup answers (it has the numbered text) take its rows;
  // otherwise the checked-mapping path gives all of them.
  const out = new Map<string, Record<string, unknown>>();
  const noted = new Map<string, Map<string, Record<string, unknown>>>();
  for (const row of rows) {
    const basis = JSON.parse(String(row.basis_json)) as {
      mapping_id: string;
      evidence: unknown;
    };
    const source = String(row.source_revision_id);
    const mapped =
      row.mapped_span_id == null ? null : String(row.mapped_span_id);
    for (const position of positions.get(Number(row.reader_order)) ?? []) {
      if (!answered.get(position)?.has(source)) continue;
      if (mapped) noteRow(noted, mapped, row);
      const key = JSON.stringify([
        position,
        source,
        row.role,
        basis.mapping_id,
        mapped,
      ]);
      const seen = out.get(key);
      if (seen) {
        seen.ordinal = Math.min(Number(seen.ordinal), Number(row.ordinal));
        continue;
      }
      out.set(key, {
        position,
        reader_ref: row.reader_ref,
        source_revision_id: source,
        role: row.role,
        ordinal: Number(row.ordinal),
        mapping_id: basis.mapping_id,
        status: row.status,
        basis_json: JSON.stringify(basis.evidence),
        gap_reason: row.gap_reason,
        span_id: mapped,
        role_order: row.role === 'superscription' ? 0 : 1,
      });
    }
  }
  return {rows: [...out.values()], answered, notes: annotated(noted)};
}

/** Collects a row's notes under its mapped span, once per note: the whole verse's notes when
 *  present, none when the row records none. */
function noteRow(
  noted: Map<string, Map<string, Record<string, unknown>>>,
  mapped: string,
  row: Record<string, unknown>,
) {
  const notes = noted.get(mapped) ?? new Map<string, Record<string, unknown>>();
  noted.set(mapped, notes);
  if (row.notes_state !== 'present') return;
  const list: unknown = JSON.parse(String(row.notes_json ?? '[]'));
  for (const note of Array.isArray(list) ? list : [])
    if (isObject(note))
      notes.set(String(note.id), note as Record<string, unknown>);
}

const parsedObject = (value: unknown): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return isObject(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** Each mapped span's notes in note-ID order, as the checked-mapping route gives them
 *  (`native_span_id` when the note is on another span than the mapped one). */
function annotated(
  noted: Map<string, Map<string, Record<string, unknown>>>,
): Map<string, PassageAnnotation[]> {
  const notes = new Map<string, PassageAnnotation[]>();
  for (const [mapped, found] of noted)
    notes.set(
      mapped,
      [...found.values()]
        .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))
        .map(note => ({
          kind: String(note.kind),
          provider: String(note.provider),
          details: parsedObject(note.details_json),
          ...(note.span_id !== mapped
            ? {native_span_id: String(note.span_id)}
            : {}),
        })),
    );
  return notes;
}

const answersAll = (
  looked: Looked,
  sources: string[] | null,
  first: number,
  end: number,
) =>
  sources !== null &&
  Array.from({length: end - first}, (_, at) => first + at).every(position =>
    sources.every(source => looked.answered.get(position)?.has(source)),
  );

/** One page of reader mapping rows after `after`. Where a selected passage lookup answers a
 *  verse of a source, its rows come by key; every other verse and source keeps the
 *  checked-mapping path (decision 0049). The page covers at most PAGE reference positions,
 *  so the two routes stay in one order. Null when the D1 allowance is used. */
export async function mappingPage(
  session: ReadSession,
  references: Reference[],
  sources: string[] | null,
  after: MappingKey,
): Promise<MappingPage | null> {
  const first = Math.max(after[0], 0);
  const end = Math.min(first + PAGE, references.length);
  const looked = await lookupRows(
    session,
    references.slice(first, end),
    first,
    sources,
  );
  if (looked === null) return null;
  // With named sources that the lookup answers for every verse of the page, no checked mapping
  // is left to read.
  const page = answersAll(looked, sources, first, end)
    ? {rows: [], more: false}
    : await session.queryIfAvailable('reader_mappings', {
        references: references.map((reference, position) => {
          const skip = looked.answered.get(position);
          return skip ? {...reference, skip: [...skip].sort()} : reference;
        }),
        scheme: 'nrsva/1',
        sources,
        after,
      });
  if (page === null) return null;
  let rows = [
    ...looked.rows.filter(row => compareKeys(mappingKey(row), after) > 0),
    ...page.rows,
  ]
    .filter(row => Number(row.position) < end)
    .sort((a, b) => compareKeys(mappingKey(a), mappingKey(b)));
  const last = page.rows.at(-1);
  if (page.more && last)
    rows = rows.filter(
      row => compareKeys(mappingKey(row), mappingKey(last)) <= 0,
    );
  // With no rows from either route there is nothing further to read (no source in scope).
  const more =
    page.more ||
    rows.length > PAGE ||
    (end < references.length &&
      (page.rows.length > 0 || looked.rows.length > 0));
  rows = rows.slice(0, PAGE);
  return {
    rows,
    more,
    looked: new Set(
      looked.rows.flatMap(row =>
        row.span_id == null ? [] : [String(row.span_id)],
      ),
    ),
    notes: looked.notes,
  };
}
