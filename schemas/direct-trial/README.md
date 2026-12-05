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

## Tagged-text preparation

The isolated TAHOT/TAGNT adapter `direct_trial.prepare_book` consumes a pinned
retained component, validates the actual column headings and returns chapter
content, byte locators, compact D1 key pages and a source-content audit. It uses
the existing tagged reader, reading/edition semantics, reader catalogue and
word/grammar rules. Every word row is retained in approved column order.
Repeated summaries and translation columns are excluded; original documentation
is kept once per component, and nonempty significant-variant summary cells
remain separately attributed, with exact retained-cell matches marked for
checked duplicate/placement handling. Unknown trailing data fails preparation.
No original file, prepared shard, or index is committed.

Positions encode zero-based native verse ordinal, source row ordinal and token
ordinal within the row as big-endian u32/u16/u16 (8 bytes per hit). Pages are
bounded at 256 KiB; actual provider payload limits remain to be verified.
Only base-text tokens enter the lists; a variant-only verse can be known-empty
for base-text wording while its attributed rows are still returned. Reader
ranges retain the printed marker, native order and mapped byte ranges, including
psalm titles. Unmapped reader anchors and missing analyses are reported, not
silently asserted absent. The later candidate loader must persist and verify
documentation and supplemental notes, validate complete scope coverage and
rights, resolve any gaps and replay durable corrections before publication.
These in-memory outputs are not a staged/available D1 book, and do not alter
the running application.
