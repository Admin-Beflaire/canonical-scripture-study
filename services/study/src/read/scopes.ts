import {ROUTES, SOURCE_ROUTES} from './queries.ts';
import {parseJson} from './formats.ts';
import type {ReadSession, Row} from './session.ts';

export const READER_SCHEME = 'nrsva/1';

/** One active scope as a route returned it: the basis every read of it is bound to. */
export interface Scope {
  id: string;
  generation: number;
  basis: string;
  revision: string;
  sourceKey: string;
  kind: string;
  languages: string[];
  coordinate: string;
  readerScheme: string | null;
  format: string;
  capabilities: string[];
  /** The book alias of the route; null for a scope found without a book. */
  book: string | null;
  coverage: string;
  gap: string | null;
  work: string;
  edition: string;
  textualBasis: string | null;
  attribution: unknown;
  order: [string, number, string];
}

const optional = (value: unknown) =>
  value === null || value === undefined ? null : String(value);

function scopeFrom(session: ReadSession, row: Row): Scope {
  session.note(row.scope_id, row.generation, row.basis_digest);
  return {
    id: String(row.scope_id),
    generation: Number(row.generation),
    basis: String(row.basis_digest),
    revision: String(row.source_revision_id),
    sourceKey: String(row.source_key),
    kind: String(row.kind),
    languages: parseJson(String(row.languages_json)) as string[],
    coordinate: String(row.coordinate_version),
    readerScheme: optional(row.reader_scheme_version),
    format: String(row.format),
    capabilities: parseJson(String(row.capabilities_json)) as string[],
    book: optional(row.route_alias),
    coverage: String(row.route_state ?? row.coverage_state),
    gap: optional(row.route_gap ?? row.gap_reason),
    work: String(row.work_id),
    edition: String(row.edition_id),
    textualBasis: optional(row.textual_basis),
    attribution: parseJson(String(row.attribution_json)),
    order: [
      String(row.source_key),
      Number(row.extent_order ?? 0),
      String(row.scope_id),
    ],
  };
}

export interface RouteQuery {
  /** Book aliases to route by, or null for every extent. */
  books: string[] | null;
  capability: string;
  supportedOnly: boolean;
  kind?: string;
}

/** All active scopes a request applies to, in stable source and extent order. */
export async function activeScopes(
  session: ReadSession,
  query: RouteQuery,
): Promise<Scope[]> {
  const found: Scope[] = [];
  let after: [string, number, string] = ['', -1, ''];
  const limit = session.budget.limits.rowsPerQuery;
  for (;;) {
    const rows = await session.select(ROUTES, {
      scheme: READER_SCHEME,
      books: query.books && JSON.stringify(query.books),
      source_id: null,
      kind: query.kind ?? null,
      language: null,
      capability: query.capability,
      supported_only: query.supportedOnly ? 1 : 0,
      after_source: after[0],
      after_extent: after[1],
      after_scope: after[2],
      limit,
    });
    const page = rows.map(row => scopeFrom(session, row));
    found.push(...page);
    if (page.length < limit) return found;
    after = page.at(-1)!.order;
  }
}

/** One source revision's scopes for a book in its own numbering. */
export async function sourceScopes(
  session: ReadSession,
  revision: string,
  books: string[],
): Promise<Scope[]> {
  const rows = await session.select(SOURCE_ROUTES, {
    revision,
    books: JSON.stringify(books),
  });
  return rows.map(row => scopeFrom(session, row));
}

/** The bound parameters that pin a read to the basis the route returned. */
export const bound = (scope: Scope) => ({
  scope_id: scope.id,
  generation: scope.generation,
  basis: scope.basis,
});
