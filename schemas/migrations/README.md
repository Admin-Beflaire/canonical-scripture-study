# D1 migrations

All domains use this single ordered migration sequence. `0001_evidence.sql` declares
the evidence/release tables from `schemas/evidence.v1.manifest.json`. Maintenance
Control adds its private task tables separately in this sequence.

The SQL creates tables, indexes and database integrity triggers. It includes no
acquisition, approval decision, quality executor, task orchestration or promotion
transaction. The statement guards enforce the single approved-record constraint;
they do not establish the authority of an approval reference.

D1 enforces foreign keys by default. Local SQLite tests enable them explicitly.
Each migration runs once in filename order through the deployment mechanism;
`CREATE ... IF NOT EXISTS` is deliberately avoided so drift or a duplicate apply is
reported. The initial selection row has no selected release. No live migration is
applied by adding this file or running the synthetic tests.

SQL uses SQLite/D1 JSON functions, strict tables, constraints and triggers. Consult
[D1 SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/),
[JSON functions](https://developers.cloudflare.com/d1/sql-api/query-json/) and
[migrations](https://developers.cloudflare.com/d1/reference/migrations/) for the
provider execution contract. Local SQLite checks do not establish deployed D1 behaviour.

`0002_span_navigation.sql` adds ordered native-segment navigation and its
source/kind/start-order index. It extends the same migration sequence and preserves
selected-output immutability; preparation must verify complete segment coverage.

`0004_job_results.sql` adds `maintenance_jobs.result_json`, the accepted result envelope
Control uses to pass dependency outputs to later units and the candidate to quality.

`0005_reader_references.sql` adds output-scoped reader-reference baselines and
exception links. Mapping rows are prepared before release membership. Linking a
mapping output requires its exact catalogue version in the release metadata.
Existing releases without reader-reference outputs remain compatible with the
previous schema. Preparation verifies semantic mapping and complete selected
membership before use.

`0010_aid_entries.sql` adds `aid_entries`, one lookup row per language-aid entry: its
kind, entry key, lookup key and the byte position and digest of its line in the output's
entries file. Rows are immutable and, like other output rows, cannot change while the
output is selected. The wording and details are not in D1. Older annotation-based aid
rows stay until their outputs are replaced and removed.

`0011_drop_aid_json_indexes.sql` drops the four partial indexes on JSON expressions over
`annotations.details_json` that `0008` and `0009` added for language aids. Study reads
aids through `aid_entries` only, so nothing uses them; dropping them also makes the
removal of old aid rows cheaper.

`0012_compact_aid_keys.sql` stores one integer key per language-aid output and
uses it in the entry table and its lookup indexes. The `aid_entries` view keeps
the existing preparation record shape. Study uses indexed lookups with the same
text output IDs and cursor order.

`0013_annotation_source_metadata.sql` stores identical provider and basis
values for textual-variant notes once per source revision. The `annotations`
view reconstructs the existing records. Migration preserves existing notes and
leaves other annotation kinds inline.

Apply both migrations with the Control deployment and follow with the matching
Study deployment. The previous Study build uses an index hint against
`annotations` that SQLite cannot apply to a view. Keep these steps together in
a maintenance window. A code-only rollback must use a Study build compatible
with the migrated schema.

`0014_index_routes.sql` routes a search key to the index outputs that hold it.
`0015_release_index_summary.sql` stores, per release, source and capability, the
list of the index outputs the release selects, so a search reads one row instead of
scanning every output's coverage, membership and route rows. A trigger on
`release_selection` writes it when a release becomes the current or previous one,
and the migration writes it for the releases selected now. Study reads it only when
the release has one; any other release keeps the full scan. Apply the migration
with the Control deployment before the matching Study deployment: the new Study
build reads the table when it opens a release.

`0016_drop_job_checkpoint.sql` drops the unused `checkpoint_ref` column of
`maintenance_jobs`. Apply it with the Control deployment: the previous Control build
writes the column. The `checkpointed` job state stays allowed by the table constraint
and is never written.

`0017_statement_wording.sql` adds the statement wording to `character_statements`;
an approved statement requires it. Apply it with the Study deployment before a task
prepares a statement: the new preparation writes the column and the new Study build
reads it. Earlier builds ignore it.

`0018_source_analysis_jobs.sql` adds the `analyse` job kind and preserves existing
job rows, result receipts and integrity triggers. Analysis reports are private
objects referenced by the job result and are outside release data.

`0019_passage_lookup.sql` adds the prepared passage lookup (P13): the immutable
`passage_lookup` rows of `passage_lookup` outputs, their guards, and a second
selection trigger that lists the selected lookup outputs with their reader-order
ranges in `release_index_summary` under capability `passage_lookup`. It changes no
existing table or row. Apply it with either deployment; no build writes or reads
the table until the Data Preparation and Study packages that use it.

`0020_passage_lookup_order.sql` adds an index on `passage_lookup(reader_order,
source_revision_id)`, so Study finds the selected lookup rows of a reader verse by one
index seek checked against release membership. It changes no table or row.

`0021_release_books_summary.sql` adds a third selection trigger (P14) that stores, per
release and source, the sorted list of the books the source holds in
`release_index_summary` under capability `books`: the native book codes of its selected
text outputs (the units their coverage lists) and the reader book IDs of
its selected reader-reference ranges and links. Every source with selected text gets a
list, empty when none is named. The migration fills the lists of the releases selected
now, and indexes the table by release and capability, so a read finds one capability's
rows directly. It changes no table or existing row. Apply it with either deployment before
the matching Study deployment; a Study build without P14 ignores the rows, and a release
without them is read as before.

`0022_passage_lookup_gap_notes.sql` lets a gap row of `passage_lookup` carry the notes of a
native verse that has alternate wording only (a verse a second text prints and the base text
lacks). The gap keeps its status, reason and missing text; it also names that verse
(`native_ref`, `span_id`) with `notes_state` `present`, or names none. The table is rebuilt
with the changed check; its rows, index and guards stay as they were. Apply it with either
deployment before the matching Study deployment; an earlier Study build reports such a gap
without the notes.

`0023_skip_existing_release_summaries.sql` skips each already-computed summary family
for a selected release (P15-0a). Existing rows and all summary shapes are unchanged;
missing families are still computed by the selection triggers. Apply with either
deployment. No source rebuild or backfill is needed.

`0024_passage_lookup_cleanup_indexes.sql` indexes the non-null span, mapped span, notes
output and text payload foreign keys in `passage_lookup` (P15-0c, R161-3), so
cleanup checks use indexed seeks rather than scanning the full lookup table for
each deleted parent. It changes no table, row or guard. Apply with Control
deployment before scheduled cleanup resumes. Earlier Study builds are compatible.

## Active-scope target baseline

`0025_active_scope.sql` is the first migration of the isolated target instance.
Apply it to a new empty D1, not to the existing production database. Files
`0001`–`0024` remain the legacy migration history; no existing data is copied.
The target migration sequence continues from `0025`. The trusted deployment workflow selects the explicit legacy (0001–0024) or
candidate (0025 onward) family and refuses a mismatched target/ledger. The
legacy Maintenance pause/drain/cleanup gate remains in force; the running
legacy Study is unaffected. No migration runs on merge.

The schema uses the Shared `scope-evidence/1` and `native-reference/1`
identities. Source component admission, scope generation, coverage, direct
range and header digests, independently attributed literary links, exact
key records, source-only packages and the approved statement are separate
record roles. Source kinds `package` and `statement` require their respective
record before publication. Maintenance-private task and recovery records remain
Maintenance-owned and are not introduced here.

Stage under a nonactive generation; preserve exact component and native
reference identities on reused records. The `eligible_*`,
`scope_reference` and `publishable_scope_generation` views are internal
guard inputs, not Study catalogue endpoints. The `active_*` views exclude
unselected, ineligible and unavailable records, including stale held package
references. They are selection projections, not proof of format compatibility
or complete coverage. Readers must still restrict the requested source,
scope, capability and supported catalogue/format versions; a missing row
is unknown unless checked coverage establishes absence. Index layout and
bounded access paths follow in the index work package.

A publication transaction must bind the expected active generation and
basis, checked quality and command-scope receipts, all required records,
current exclusions and available objects, and check its affected-row count.
The scope guard rejects an ineligible generation, invalid referenced
objects, and draft or competing statements. SQL checks attachment and
range bounds, not actual byte content, mapping correctness, admission
authority or receipt validity. Small corrections update affected records
and dependencies atomically; changed record fields require new dependency
identities. Shared hashing and candidate validation establish the canonical
identity across generations. Maintenance owns the complete publication,
recovery, correction and deletion-claim protocol, including useful staged
references, retention and durable receipts.

Object headers and identity are immutable. Reference attachment rejects
deleting/retired objects, including staged attachments; selection rejects
unavailable objects. A claimed key remains registered and cannot be reissued.
Actual R2 verification, protected-reference retirement and reconciliation
belong to Maintenance, not SQL execution in this schema.


`0026_direct_indexes.sql` continues the isolated target from 0025 with source
extent order, the direct reference/ordinal, structural and object-reference
indexes, direct checked unit-to-shard range projections, and the bounded direct position page constraint. The target query
and encoding declarations are in [Direct index format 1](../indexes/direct/README.md).
Historical migrations remain unchanged. No production migration or data copy.

`0027_source_row_indexes.sql` removes the unused edition/witness qualifier
columns and simplifies the exact-key namespace, primary key and seeks. It
retains all range, dependency, page and component-eligibility guards. This
migration requires an empty exact-key table and no prepared exact-key namespace
coverage; it refuses existing index evidence rather than dropping it. Apply to
the isolated candidate before loading data. The already-applied 0025–0026
history is unchanged.

`0028_control_state.sql` adds the Maintenance Control private state of the
isolated target: tasks, jobs, current exclusions (the durable withdrawal
records outside D1 stay authoritative), the attempt of each guarded
publication with a unique open attempt per scope, and the `control_guard`
view whose insert aborts the whole D1 batch when a condition is false. Data
tables are only referenced; Study never reads these tables. Apply after 0027
to the isolated candidate; no existing task or release record is copied.

### Compact locator target (0030)

`0030_compact_locators.sql` is the next migration of the isolated target.
It refuses loaded serving records, unresolved object deletion/publication and
running jobs. Existing source/component, scope/generation, original, task and
publication history is retained; old generation and object identities cannot
be reissued. A protected preservation/reset step and compatible Preparation,
Control and Study are required before applying it. No migration runs on merge.

The ordinary passage has seven columns, including a compact generation key
and two reference routes. Real exceptional mappings are separate; an ordinary
reader anchor and an exceptional mapping cannot coexist. The native coordinate
codec belongs to the source/scheme; use the existing reader catalogue ordinals
for NRSVA. Units own ordered ranges and subunit metadata; relationships own
ordered endpoint memberships. Aid namespaces hold shared metadata and point
to articles; occurrence positions are separate. The existing twenty-byte
position encoding remains until the index package settles the required search
semantics and measured page layout. Compact IDs are database keys, not portable
citation identities; exported object keys, source identities and manifests
remain the durable evidence basis. Normal locators contain no proof digests.

This migration is not deployable in isolation: downstream consumers must use
the compact contract, and affected connected tests and the approved Candidate
vertical slice must pass before any full reload.
