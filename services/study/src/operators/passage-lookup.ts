import {readerOrder} from '../../../../packages/shared/src/reader-order.ts';
import {isObject} from '../read/evidence.ts';
import type {ReaderMappingInput} from '../read/queries.ts';
import type {QueryResult, ReadSession} from '../read/session.ts';
import {bookCodes, leftOut, readFrom} from './passage-books.ts';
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
  /** The first reference position after this page. */
  end: number;
  /** No source is read for any reference: every source in scope lacks its book (P14). */
  none: boolean;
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
 *  the rows name. Only rows of outputs the current release selects, and of the sources each
 *  verse is read from (P14), are read. */
async function lookupRows(
  session: ReadSession,
  window: Reference[],
  first: number,
  need: (string[] | null)[],
): Promise<Looked | null> {
  const empty: Looked = {rows: [], answered: new Map(), notes: new Map()};
  const positions = new Map<number, number[]>();
  const read = new Map<number, string[] | null>();
  window.forEach((reference, at) => {
    const sources = need[first + at];
    if (sources?.length === 0) return;
    const order = readerOrder(reference.ref)!;
    positions.set(order, [...(positions.get(order) ?? []), first + at]);
    read.set(order, sources);
  });
  if (!read.size || !session.release.lookups) return empty;
  const found = await session.queryIfAvailable('lookup_rows', {
    orders: [...read]
      .sort((a, b) => a[0] - b[0])
      .map(([order, sources]) => ({order, sources})),
  });
  return found === null ? null : grouped(complete(found), positions);
}

/** Past the row limit the last key (output and reader order) may be cut off: it is left out,
 *  so its verse keeps the checked mapping. */
function complete(found: QueryResult): Record<string, unknown>[] {
  const last = found.rows.at(-1);
  return found.more && last
    ? found.rows.filter(
        row =>
          row.output_id !== last.output_id ||
          row.reader_order !== last.reader_order,
      )
    : found.rows;
}

/** The span a lookup row stands for: its mapped span. A gap names none; one that carries a
 *  second text's wording names the native verse holding it, which then stands for the gap,
 *  with its notes. */
const spanOf = (row: Record<string, unknown>): string | null => {
  const named = row.mapped_span_id ?? row.span_id;
  return named == null ? null : String(named);
};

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
    const mapped = spanOf(row);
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

/** Per reference position: the sources it is read from (null when not known) and those left
 *  out because their book list lacks its book (P14). */
interface Scope {
  need: (string[] | null)[];
  out: string[][];
}

function scopeOf(
  session: ReadSession,
  references: Reference[],
  sources: string[] | null,
): Scope {
  const {books} = session.release;
  const codes = references.map(reference => bookCodes(reference));
  return {
    need: codes.map(c => readFrom(books, c, sources)),
    out: codes.map(c => leftOut(books, c, sources)),
  };
}

/** Whether the lookup answers every source each verse of the page is read from. */
const answersAll = (looked: Looked, scope: Scope, first: number, end: number) =>
  Array.from({length: end - first}, (_, at) => first + at).every(position => {
    const need = scope.need[position];
    return (
      need !== null && need.every(s => looked.answered.get(position)?.has(s))
    );
  });

/** The sources the checked mapping skips per reference: those the lookup answered and those
 *  left out. */
const withSkips = (
  references: Reference[],
  looked: Looked,
  scope: Scope,
): Reference[] =>
  references.map((reference, position) => {
    const skip = new Set([
      ...(looked.answered.get(position) ?? []),
      ...scope.out[position],
    ]);
    return skip.size ? {...reference, skip: [...skip].sort()} : reference;
  });

/** Whether a reference after the page is still to be read. Without book lists, only when
 *  this page found rows (otherwise no source is in scope). */
const laterToRead = (
  session: ReadSession,
  scope: Scope,
  end: number,
  found: boolean,
) =>
  session.release.books
    ? scope.need.slice(end).some(need => need === null || need.length > 0)
    : found;

/** One page of reader mapping rows after `after`. Where a selected passage lookup answers a
 *  verse of a source, its rows come by key; every other verse and source keeps the
 *  checked-mapping path (decision 0049). A source whose book list lacks the verse's book is
 *  not read for it, and a reference no source is read for is passed over (P14). The page
 *  covers at most PAGE reference positions, so the two routes stay in one order. Null when
 *  the D1 allowance is used. */
export async function mappingPage(
  session: ReadSession,
  references: Reference[],
  sources: string[] | null,
  after: MappingKey,
): Promise<MappingPage | null> {
  const scope = scopeOf(session, references, sources);
  const none = scope.need.every(need => need?.length === 0);
  let first = Math.max(after[0], 0);
  while (first < references.length && scope.need[first]?.length === 0) first++;
  const start: MappingKey =
    first > after[0] ? [first, '', -1, -1, '', ''] : after;
  const end = Math.min(first + PAGE, references.length);
  const looked = await lookupRows(
    session,
    references.slice(first, end),
    first,
    scope.need,
  );
  if (looked === null) return null;
  // With every source a verse is read from answered by the lookup, no checked mapping is left
  // to read.
  const page =
    first >= end || answersAll(looked, scope, first, end)
      ? {rows: [], more: false}
      : await session.queryIfAvailable('reader_mappings', {
          references: withSkips(references, looked, scope),
          scheme: 'nrsva/1',
          sources,
          after: start,
        });
  if (page === null) return null;
  let rows = [
    ...looked.rows.filter(row => compareKeys(mappingKey(row), start) > 0),
    ...page.rows,
  ]
    .filter(row => Number(row.position) < end)
    .sort((a, b) => compareKeys(mappingKey(a), mappingKey(b)));
  const last = page.rows.at(-1);
  if (page.more && last)
    rows = rows.filter(
      row => compareKeys(mappingKey(row), mappingKey(last)) <= 0,
    );
  const found = page.rows.length > 0 || looked.rows.length > 0;
  const more =
    page.more ||
    rows.length > PAGE ||
    (end < references.length && laterToRead(session, scope, end, found));
  return {
    rows: rows.slice(0, PAGE),
    more,
    looked: new Set(
      looked.rows.flatMap(row =>
        row.span_id == null ? [] : [String(row.span_id)],
      ),
    ),
    notes: looked.notes,
    end,
    none,
  };
}
