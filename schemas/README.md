# Data declarations

`evidence.v1.manifest.json` locates the record contracts, shared native-reference
schema and single D1 migration sequence. `evidence-records.v1.schema.json` defines
named records under `$defs`; consumers validate against the appropriate definition
(for example `urn:css:evidence-records:1#/$defs/native_span`). Extra record fields
are rejected. No executable application or source collection is defined here.

JSON-column fields (`*_json`) contain decoded objects/arrays in these contracts;
SQL adapters serialize them as UTF-8 JSON text. JSON booleans become SQLite 0/1.
The native-reference schema remains the common TypeScript/Python identity contract.
Source-specific `details_json` and versioned method/coordinate identifiers preserve
provider-specific information without adding a table for each source.

## Record boundaries

- Work, edition, representation and exact source revision have separate identities.
  Admissions assess each component, both-host eligibility and public redistribution
  independently. A schema-valid synthetic row is not an actual source admission.
- Prepared outputs identify exact inputs, method/version, parameters, extent and
  validation basis. Artifacts retain byte digest/size/format and a portable object
  key. Original artifacts have no output; generated artifacts name their output.
  Bucket/account bindings are separate configuration, never part of the stored key.
- D1 text payloads use SHA-256 content IDs; sharing bytes does not merge source
  identity or attribution. Native spans use the exact source/coordinate basis and
  ordered segments. Their body is a D1 payload, registered R2 ranges, or an explicit
  gap. R2 ranges map segment ordinals to bounded, uncompressed UTF-8 bytes and their
  digests; long non-biblical bodies belong in R2.
- Annotations and ordered relationship members retain attribution, uncertainty,
  direction, gaps and multiple endpoints. Bulk word occurrences/grammar belong in
  the separate index formats, not in these D1 records.
- Coverage belongs to an output rather than a release, so it can be prepared early
  and reused. Each row covers one capability/revision for that output; its extent
  object can include multiple native units/segments. Missing/partial/unresolved
  states retain limitations.
- Study packages hold attributed source references and dependencies. External/not-held
  references carry a locator, never an invented held revision. No answer field or
  general findings/teachings acceptance mechanism exists.
- Character statements retain a named/versioned approval reference, the wording and
  its Scripture basis as reader references. Synthetic approval references in tests
  have no operational authority.
  Statement metadata must precede release membership; only an approved record can
  be included, with at most one per release. The statement is a conclusion check.

## Selection and validation

`release_outputs` provides indexed membership; unchanged outputs can belong to
multiple releases. The seeded `release_selection` singleton has null current/previous
IDs before the first release. Maintenance selects a checked compatible release in
one transaction, retaining the previous selection for operational rollback. Study
resolves current once per request and restricts each evidence read to that membership.
Control removes the membership of a release that is neither current, previous nor needed by
an open task, and then the saved outputs nothing kept uses, each whole in one transaction and followed by its stored objects, and reports the objects and bytes removed and any left after a bucket error (`services/maintenance/control/src/cleanup.ts`);
release records stay, and a release without members is not selected again.
Membership inserts/deletes are rejected for both current and previous releases;
Rows belonging to either selected output set also reject inserts/deletes, including
relationship members through their parent relationship. Output-scoped evidence rows
reject updates; unselected candidate construction/cleanup uses explicit insert/delete.
These declarations perform no promotion and add no per-read permission engine.

Validate named JSON records before writing them. SQL enforces foreign keys, source
hierarchy, JSON column containers, body alternatives, selection shape and statement
membership integrity. JSON Schema checks nested record shapes and safe scalar types.
Neither alone establishes semantic source bounds, input/dependency existence inside
JSON, body-range artifact/segment alignment, hash correctness, complete admission,
release-wide endpoint membership or format compatibility. Maintenance quality/scope
checks must establish those properties before selection, including the recorded
both-host eligibility of each admitted component. An opaque receipt reference does
not prove that a check passed. Records and referenced outputs/payloads/artifacts are
immutable preparation results; changed evidence gets new identified outputs.
Study's later adapter supplies bounded authenticated reads and digest verification.

## Construction checks

The same permitted synthetic fixture in `tests/conformance/evidence-records.v1.json`
is consumed by TypeScript schema/native-reference checks and Python SQLite/native
reference checks. It tests two releases, reused output coverage, ordered multi-endpoint
relationships, exact UTF-8 ranges, per-component admission distinctions, portable keys,
source-only packages, statement selection and transaction failure preserving current.
These fixtures neither apply a D1 migration nor access R2 or admit actual sources.

Run `npm run check`. Provider deployment/configuration, real-source preparation,
index encodings and application read/write behaviour are supplied separately.

## Maintenance job envelopes

`maintenance/jobs.v1.schema.json` defines the versioned job input and
result envelopes exchanged between Maintenance Control and the
preparation executor (`$defs/job_input`, `$defs/job_result`). Both sides validate
the same keyword subset at runtime and reject unknown fields; artifact references
carry registered identity, SHA-256 digest and size. Envelopes pass task IDs and
registered references, never scripts, branches, URLs or object paths.

## Language-aid entries

`aid-entries/records.v1.schema.json` defines the `aid_entry` record: one small row per
language-aid entry (lexicon entry, grammar expansion or proper name) with its lookup key
and the position and SHA-256 digest of the entry's line in the output's entries file.
The entries file (`application/x-ndjson; profile=aid-entries`) holds one line per entry
with its wording, coordinates and details. Study finds an entry in D1 by its key and
reads and verifies its line in R2. Method `language-aids/2` produces this shape.

## Reader navigation

`reader-references/nrsva-1.json` contains the versioned NRSVA reader numbering
inventory. Its [provenance and notice](reader-references/NOTICE.md) describe the
reference basis. `reader-references/nrsva-reconciliation-1.json` lists the 64 labels of the
StandardTable input that this inventory does not carry, each with its evidence and the
owner's approval; it is a fixed input of the NRSVA list's coverage check. Reader IDs use `Book.chapter.verse` with the catalogue book ID.
`last_verses` is indexed by chapter starting at 1. A chapter starts at verse 1
unless `first_verse_overrides` supplies a different first number. Numbering defines
reference slots. Evidence and its availability come from admitted native sources.

A baseline's `checked_extent_json.ranges` lists inclusive `first_verse` and
`last_verse` ranges within a `book_id` and `chapter`. Preparation checks their
bounds against the catalogue and admitted source markers and excludes each
explicitly linked reader reference. Resolvers check explicit links first, then
checked extents. An unresolved explicit link still takes precedence. Retrieve
only links and baselines selected for the same release and source revision.
A superscription links against reader verse 1, with a separately linked numbered
span or explicit gap. Keep its native marker and precise boundaries in the
evidence. Preparation checks linked span membership, group completeness and
native scalar bounds before selection.

Release `schema_versions_json.reader_scheme_version` records the exact
catalogue version for mapping outputs. Deployment and application consumers
declare support for that version as their reader and preparation paths ship.

## Scoped evidence contracts

`scope-evidence.v1.schema.json` declares the shared target scope basis,
ordered reader-to-native mappings, exact serving-object/range locators, object
lifecycle states and checked-record dependency basis. A scope basis is a checked
active or candidate version, not permission to select it. A null reader catalogue
version is for material without reader navigation. A missing, ambiguous or
unresolved link retains its exact source/coordinate basis and carries a gap
rather than an invented native target. A disputed
link retains explicitly attributed candidate counterparts, not established text
equivalence. The independent catalogue and native-reference contracts remain.

The object key is relative to the configured serving bucket; retirement time is
Unix seconds and never alone authorizes deletion. Header and range offsets/lengths
are bytes, not native scalar offsets. A known-empty or unavailable range is
represented by coverage, not a fabricated locator. Object bounds, header/range
hashes, source attribution, compatible versions, protected references and atomic
availability are checked by the owning preparation, Control and Study components.
The dependency record digest covers all relevant checked domain fields (including
locator, mapping, notes, structure and coverage as applicable), excluding its own
identity and generation; the common identity also binds source, coordinate,
format and input/method basis. Different checked evidence must not share an ID.

`maintenance/jobs.v2.schema.json` extends the existing registered-reference job
envelope with checkpoint references and a scope ID plus expected basis digest
(null before first publication) in the input constraints. The candidate digest is
supplied when known. The existing job basis digest binds the instructed scope and
inputs; a result repeats it. These formats are staged for consumer migration; the
version 1 contracts and existing Worker/executor paths remain unchanged. The shared
synthetic fixtures exercise both languages without provider operations.

## Active-scope target

The target baseline is `migrations/0025_active_scope.sql`; the earlier
declarations and manifest describe legacy evidence only. New target instances
use the scoped identities in `scope-evidence.v1.schema.json` and the shared
native-reference contract. See [migration boundaries](migrations/README.md#active-scope-target-baseline).
