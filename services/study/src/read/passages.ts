import {
  REFERENCE,
  UNIT_LINKS,
  UNIT_MEMBERS,
  UNIT_OVERLAP,
  UNIT_RANGES,
} from './queries.ts';
import {bound, type Scope} from './scopes.ts';
import type {ReadSession, Row} from './session.ts';

/** The keyset of the reference seek: native order, reference ordinal, key, role, piece. */
export type RowKey = [number, number, string, string, number];
export const FIRST_ROW: RowKey = [-1, -1, '', '', -1];

export interface ReferenceQuery {
  scheme: string;
  /** Exact reference keys, or null to seek the ordinal interval. */
  keys: string[] | null;
  first: number;
  last: number;
  after: RowKey;
}

const MAX_ROWS = 4000;
const MAX_LOOKUPS = 500;
/** Checked lookup rows by their immutable dependency identity, and the lookups seen. No
 *  wording is kept: it is read from R2 and verified on every request. */
const ROWS = new Map<string, Row>();
const SEEN = new Set<string>();

function remember(rows: Row[], format: string) {
  for (const row of rows) {
    const key = `${row.dependency_id}:${format}`;
    ROWS.delete(key);
    if (ROWS.size >= MAX_ROWS) ROWS.delete(ROWS.keys().next().value!);
    ROWS.set(key, row);
  }
}

function params(
  session: ReadSession,
  scope: Scope,
  query: ReferenceQuery,
  dependencies: boolean,
) {
  const [native, reference, key, role, piece] = query.after;
  return {
    ...bound(scope),
    scheme: query.scheme,
    book: scope.book,
    references: query.keys && JSON.stringify(query.keys),
    first_ordinal: query.first,
    last_ordinal: query.last,
    after_native: native,
    after_reference: reference,
    after_key: key,
    after_role: role,
    after_piece: piece,
    limit: session.budget.limits.rowsPerQuery,
    dependencies_only: dependencies ? 1 : 0,
  };
}

/** Index rows of one routed scope. A first lookup reads full rows; a repeated one reads the
 *  dependency identities and fetches only the changed rows, together, on the same basis. */
export async function referenceRows(
  session: ReadSession,
  scope: Scope,
  query: ReferenceQuery,
): Promise<{rows: Row[]; more: boolean}> {
  const lookup = JSON.stringify([scope.id, scope.book, query]);
  const warm = SEEN.has(lookup);
  const found = await session.select(
    REFERENCE,
    params(session, scope, query, warm),
  );
  const more = found.length >= session.budget.limits.rowsPerQuery;
  let rows = found;
  if (warm) {
    const missing = found.filter(
      row => !ROWS.has(`${row.dependency_id}:${scope.format}`),
    );
    session.budget.recordCache(!missing.length);
    if (missing.length) {
      const keys = [...new Set(missing.map(row => String(row.reference_key)))];
      remember(
        await session.select(
          REFERENCE,
          params(session, scope, {...query, keys}, false),
        ),
        scope.format,
      );
    }
    rows = found.map(row => ({
      ...ROWS.get(`${row.dependency_id}:${scope.format}`),
      ...Object.fromEntries(
        Object.entries(row).filter(([, value]) => value !== null),
      ),
    }));
  } else remember(found, scope.format);
  if (SEEN.size >= MAX_LOOKUPS) SEEN.delete(SEEN.keys().next().value!);
  SEEN.add(lookup);
  return {rows, more};
}

/** Every page of one keyset statement; `after` names the keyset of a page's last row. */
async function paged(
  session: ReadSession,
  sql: string,
  params: Row,
  first: Row,
  after: (last: Row) => Row,
): Promise<Row[]> {
  const found: Row[] = [];
  const limit = session.budget.limits.rowsPerQuery;
  for (let keyset = first; ; keyset = after(found.at(-1)!)) {
    const rows = await session.select(sql, {...params, ...keyset, limit});
    found.push(...rows);
    if (rows.length < limit) return found;
  }
}

/** The independently published unit assertions linked to the requested reader references. */
export function unitLinks(
  session: ReadSession,
  scope: Scope,
  keys: string[],
): Promise<Row[]> {
  return paged(
    session,
    UNIT_LINKS,
    {
      ...bound(scope),
      scheme: 'nrsva/1',
      book: scope.book,
      references: JSON.stringify(keys),
    },
    {
      after_source: '',
      after_scope: '',
      after_key: '',
      after_unit: '',
      after_piece: -1,
    },
    last => ({
      after_source: last.source_key,
      after_scope: last.scope_id,
      after_key: last.reference_key,
      after_unit: last.unit_key,
      after_piece: last.piece,
    }),
  );
}

/** Every unit span that overlaps an interval of reader order, nested ones included. */
export function unitOverlap(
  session: ReadSession,
  scope: Scope,
  book: string,
  [first, last]: [number, number],
): Promise<Row[]> {
  return paged(
    session,
    UNIT_OVERLAP,
    {
      ...bound(scope),
      scheme: 'nrsva/1',
      book,
      first_ordinal: first,
      last_ordinal: last,
      target_source_id: null,
    },
    {after_start: -1, after_end: -1, after_unit: '', after_piece: -1},
    row => ({
      after_start: row.target_start_ordinal,
      after_end: row.target_end_ordinal,
      after_unit: row.unit_key,
      after_piece: row.piece,
    }),
  );
}

/** The ordered member spans of the named units. */
export function unitMembers(
  session: ReadSession,
  scope: Scope,
  units: string[],
): Promise<Row[]> {
  return paged(
    session,
    UNIT_MEMBERS,
    {...bound(scope), unit_keys: JSON.stringify(units)},
    {after_unit: '', after_piece: -1},
    row => ({after_unit: row.unit_key, after_piece: row.piece}),
  );
}

/** The keyset of the unit range seek. */
export type RangeKey = [number, string, number, number, string, number];
export const FIRST_RANGE: RangeKey = [-1, '', -1, -1, '', -1];

export const rangeKey = (row: Row): RangeKey => [
  Number(row.request_index),
  String(row.source_key),
  Number(row.span_piece),
  Number(row.extent_order),
  String(row.target_scope_id),
  Number(row.range_piece),
];

/** Checked text ranges of units in the current target scopes. */
export async function unitRanges(
  session: ReadSession,
  structure: Scope,
  units: string[],
  after: RangeKey,
): Promise<{rows: Row[]; more: boolean}> {
  const limit = session.budget.limits.rowsPerQuery;
  const [request, source, span, extent, scope, range] = after;
  const rows = await session.select(UNIT_RANGES, {
    ...bound(structure),
    unit_keys: JSON.stringify(units),
    target_source_id: null,
    language: null,
    capability: 'source_context',
    after_request: request,
    after_source: source,
    after_span: span,
    after_extent: extent,
    after_scope: scope,
    after_range: range,
    limit,
  });
  for (const row of rows)
    session.note(
      row.target_scope_id,
      row.target_generation,
      row.target_basis_digest,
    );
  return {rows, more: rows.length >= limit};
}

/** All checked text ranges of units. */
export async function allUnitRanges(
  session: ReadSession,
  structure: Scope,
  units: string[],
): Promise<Row[]> {
  const found: Row[] = [];
  for (let after = FIRST_RANGE; ; after = rangeKey(found.at(-1)!)) {
    const {rows, more} = await unitRanges(session, structure, units, after);
    found.push(...rows);
    if (!more) return found;
  }
}
