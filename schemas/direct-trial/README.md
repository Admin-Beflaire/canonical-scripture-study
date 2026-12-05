# Isolated direct-data trial

This schema and its SQL statements are for an independent, empty trial database.
They are not part of `schemas/migrations/` and must never be applied to the
running application's database. Nothing imports these statements into a Worker
or changes its bindings.

- `0001_schema.sql`: direct source/scope, route, object, passage, structural
  reference and exact-key tables. Source rights and scope completeness must be
  validated by the candidate loader before publication.
- `passage.sql`, `exact-key.sql`, `catalogue.sql`: scoped, active-generation
  reference/entry reads. The catalogue identifies not-loaded scopes; the other
  reads return only active records. A gap is explicit; an absent record is not
  proof of absence. Word and note records carry recorded delivery order even
  when the mapping has a gap (no invented native identity).
- `exact-key.sql`: the caller supplies a bounded JSON array in `:requests`,
  each entry with family, language, key, capability, after_scope, after_ordinal
  and page_size. The optional scheme/book alias, scope ID and source ID filter
  eligible scopes before key seeks. Each request index has independent pages
  and scope/total counts; positions outside the page are not materialized. Runtime
  request validation, missing-evidence limitations and cursor encoding remain
  loader/reader integration work.
- `structure.sql`: future attributed structural records own their links and
  ordered reference spans, not duplicate text offsets. Resolves the current
  text and recorded order within each span in the same statement. Target routes
  and endpoint seeks are bounded to the requested spans; bounds are computed once per span and target scope.
- `publish.sql`: guarded single-row switch after the candidate loader has
  verified complete staging. The guard is not a data validation routine.
  The caller must check exactly one change.

The synthetic SQLite tests exercise the SQL contract, not real sources,
Cloudflare row costs, object integrity, the full loader or production behavior.
Those require the subsequent isolated implementation and comparison. No
source bytes, production IDs, credentials, generated data or deployment paths
are included.
