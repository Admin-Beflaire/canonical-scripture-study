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
  notes: Map<string, PassageAnnotation[]> | null;
}

type Reference = ReaderMappingInput['references'][number];
const PAGE = 20; // the reader_mappings page size

interface Looked {
  rows: Record<string, unknown>[];
  answered: Map<number, Set<string>>;
  /** Mapped span → the whole verses whose notes it carries (notes present). */
  noted: Map<string, string[]>;
}

/** The prepared lookup rows (P13) for the page's verses, in the mapping-row shape: a composite
 *  target once, as its mapped span, with the recorded mapping ID and evidence. */
async function lookupRows(
  session: ReadSession,
  window: Reference[],
  first: number,
  sources: string[] | null,
): Promise<Looked | null> {
  const empty: Looked = {rows: [], answered: new Map(), noted: new Map()};
  const positions = new Map<number, number[]>();
  window.forEach((reference, at) => {
    const order = readerOrder(reference.ref)!;
    positions.set(order, [...(positions.get(order) ?? []), first + at]);
  });
  const orders = [...positions.keys()];
  if (!orders.length) return empty;
  const outputs = await session.queryIfAvailable('lookup_outputs', {
    sources,
    first: Math.min(...orders),
    last: Math.max(...orders),
  });
  if (outputs === null) return null;
  const keys: [string, number][] = outputs.rows.flatMap(output =>
    orders
      .filter(
        order =>
          order >= Number(output.first_order) &&
          order <= Number(output.last_order),
      )
      .map(order => [String(output.output_id), order] as [string, number]),
  );
  if (!keys.length) return empty;
  const found = await session.queryIfAvailable('lookup_rows', {keys});
  if (found === null) return null;
  // A verse cut off by the row limit is left to the checked-mapping path.
  const cut = found.more ? Number(found.rows.at(-1)?.reader_order) : null;
  return grouped(
    found.rows.filter(row => Number(row.reader_order) !== cut),
    positions,
  );
}

function grouped(
  rows: Record<string, unknown>[],
  positions: Map<number, number[]>,
): Looked {
  const out = new Map<string, Record<string, unknown>>();
  const answered = new Map<number, Set<string>>();
  const noted = new Map<string, string[]>();
  for (const row of rows) {
    const basis = JSON.parse(String(row.basis_json)) as {
      mapping_id: string;
      evidence: unknown;
    };
    const source = String(row.source_revision_id);
    const mapped =
      row.mapped_span_id == null ? null : String(row.mapped_span_id);
    if (mapped && row.notes_state === 'present') {
      const verses = noted.get(mapped) ?? [];
      if (!verses.includes(String(row.span_id)))
        verses.push(String(row.span_id));
      noted.set(mapped, verses);
    }
    for (const position of positions.get(Number(row.reader_order)) ?? []) {
      if (row.role === 'numbered_text')
        answered.set(
          position,
          new Set([...(answered.get(position) ?? []), source]),
        );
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
  // Only a verse and source the lookup answers (it has the numbered text) take its rows;
  // otherwise the checked-mapping path gives all of them.
  const answers = (row: Record<string, unknown>) =>
    answered.get(Number(row.position))?.has(String(row.source_revision_id)) ??
    false;
  return {rows: [...out.values()].filter(answers), answered, noted};
}

const parsedObject = (value: unknown): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return isObject(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** Notes of the whole verses lookup rows name as present, by verse span, attached to each
 *  mapped span as the checked-mapping route attaches them (`native_span_id` when they differ). */
async function lookupNotes(
  session: ReadSession,
  noted: Map<string, string[]>,
): Promise<Map<string, PassageAnnotation[]> | null> {
  const verses = [...new Set([...noted.values()].flat())];
  const byVerse = new Map<string, Record<string, unknown>[]>();
  for (let at = 0; at < verses.length; at += 20) {
    let after: [string, string] | null = null;
    do {
      const page: QueryResult | null = await session.queryIfAvailable(
        'annotations',
        {
          span_ids: verses.slice(at, at + 20),
          after,
        },
      );
      if (page === null) return null;
      for (const note of page.rows)
        byVerse.set(String(note.span_id), [
          ...(byVerse.get(String(note.span_id)) ?? []),
          note,
        ]);
      const last = page.rows.at(-1);
      after =
        page.more && last ? [String(last.span_id), String(last.id)] : null;
    } while (after);
  }
  const notes = new Map<string, PassageAnnotation[]>();
  for (const [mapped, targets] of noted) {
    const found = targets
      .flatMap(verse => byVerse.get(verse) ?? [])
      .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
    notes.set(
      mapped,
      found.map(note => {
        return {
          kind: String(note.kind),
          provider: String(note.provider),
          details: parsedObject(note.details_json),
          ...(note.span_id !== mapped
            ? {native_span_id: String(note.span_id)}
            : {}),
        };
      }),
    );
  }
  return notes;
}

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
  const page = await session.queryIfAvailable('reader_mappings', {
    references: references.map((reference, position) => {
      const skip = looked.answered.get(position);
      return skip ? {...reference, skip: [...skip].sort()} : reference;
    }),
    scheme: 'nrsva/1',
    sources,
    after,
  });
  if (page === null) return null;
  const notes = await lookupNotes(session, looked.noted);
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
    notes,
  };
}
