# Direct index format 1 — source-row method 2

Target declarations on migrations 0025–0028. The existing R2 index contracts
remain legacy; none of these access paths reads a posting manifest, directory or
release summary. Preparation (#175) writes and validates this format; Study
(#177) executes the statements in `services/study/src/read/queries.ts`, the one
source of this SQL, and verifies serving bytes. Deployment follows separately (#178).

## Source and index basis

Use `ROUTES` with a JSON array of validated books (or null for all extents),
language, optional source, requested capability and `supported_only`. It returns active eligible
scopes, including their route/extent coverage and whether the requested
capability is supported. Source order is stable by source key, then the checked
numeric `extent_order` in source-native order, then scope ID. Preparation assigns
extent order across a source's extents; reader order is not source order.
Unselected/private/withdrawn scopes are not returned. A missing route or
capability does not establish absence. Consumers check supported coordinate,
reader catalogue and serving formats before using a scope.

Each generation's `coverage_json.exact_keys` is an array of distinct records
identified by `family, language, method_version`.
Each has a checked `state` (available, known_empty, partial, missing, unresolved),
a gap reason where applicable, the exact checked extent, normalization rule,
tokenizer version, analysis/input basis and index encoding (`direct-positions/1`
for position pages). The nonempty `component_ids` array declares all exact
admitted input components of the namespace, including components with no hits.
For lexicon-derived lemma analysis this includes the exact admitted lexicon
components. Occurrence pages themselves remain owned by the text source.
Declare this set before writing pages. SQL rejects undeclared page components
and prevents coverage updates from dropping a component with remaining pages.
Preparation validates the set against the complete input basis (including
zero-hit components); Control publishes it with its checked pages/coverage
and maintains it in the guarded correction transaction. Method versions
distinguish changed normalization, tokenization or analysis basis. These attributes are shared once per namespace;
each page retains its own component, coverage, dependency and exact key.
Only a compatible checked namespace with complete coverage can establish
absence of an unlisted key. Explicit gap records can narrow that coverage.
No namespace, unsupported format or missing capability means unknown/unindexed.
If any declared component stops being eligible (including withdrawal), withhold
the entire affected namespace, pages and counts until a checked correction.
The read checks only the small component set by identity, not every key's pages;
a null namespace/count is unknown, never zero. Unrelated namespaces retain their
independently checked coverage. Route discovery omits exact namespace metadata;
only the eligibility-aware exact-key seek establishes its coverage.

Retain the existing script-aware normalization: use the same named source
rules as the existing indexes (Hebrew pointed without cantillation/meteg/puncta,
Greek folded word/form, Greek NFC lemma); retain exact grammar codes and
attributed extended Strong/homonym/entry IDs. Keys are the normalized values
without the old posting-file family prefix; family and language are separate
columns. No SQL normalization or substring search on key columns. A bare
extended lexical request must either be explicitly resolved to the source's
full subkeys or return the specific hint to supply the full extended key
(including its suffix, e.g. H0001a); a bare-key miss alone is not proof of absence.
Distinct homonyms and analyses remain in the serving evidence.
Use NFC Unicode lemma keys when the source provides a lemma but no Strong identifier.
Direct lexical-entry indexes (`lexical-keys/1`) use those same exact keys, including explicitly listed
comma-separated spellings; separate articles stay separate. Pinned admitted Greek
lexicon originals may support an assignment only when exact single-lemma matches
agree on one Strong identifier. Preserve derived assignment provenance as attributed
verse notes, never as original text tags. Conflicting or insufficient evidence
leaves the Unicode key; a word without a known lemma remains a word hit, not a
fabricated lemma. The lemma namespace records the checked analysis basis.

## Position pages

`direct-positions/1`: fixed-width unsigned big-endian tuples of five 32-bit
integers (20 bytes each), in lexicographic numeric order:

1. actual word/token order in the complete serving source row stream;
2. ordinal of the containing **serving source native range**, not its reader alias;
3. zero-based row within that complete native range, counting across ordered pieces;
4. zero for the common source-row method (reopen the entire attributed row);
5. zero-based word/token within the row (zero for a single-word row).

The range ordinal seeks the native scheme's stored passage (including all
pieces); row/token recover the exact source row and all its attributed readings.
A witness-only row may have a different serving anchor from the witness's
native verse: the retained row supplies witness-native coordinate/order,
reading identity, correspondence, coverage, grades, evidence and kaige.
All text corpora use one source-row namespace per key family/language, with
`method_version=source-rows/2`. It denotes source-row hits, not base-text
counts. No separate edition
or witness pages are produced. Count shared rows only once per key and token;
distinct variant word rows remain discoverable. Derive edition/base/witness
counts and reading details from the attributed rows, never treat source-row
counts as base-text counts. Notes are not additional word occurrences.

Sort and deduplicate the **entire** namespace/key occurrence list before splitting
into sequential pages (ordinal starts at zero). Multiple analyses matching the
same word produce one tuple; different words on one row remain distinct.
Preparation checks round-trip identity and strictly increasing positions across
page boundaries, exact counts and coverage. The shared packer and decoder
implement the numeric format; a continuation binds the same version and basis.
Every BLOB has exactly 20 bytes per hit with a hard encoding ceiling of 4,096
hits (81,920 bytes). Choose smaller operational page and request limits only
after the #179 fit measurement; fixture limits are not adopted production limits.
No empty position pages: use a checked gap or namespace coverage instead.
Aid entries use the existing entry branch with native reference and verified
object/range/sha256; distinct homonyms do not collapse. Position count is not
an entry or chunk count.

## Access paths and continuation

- `REFERENCE`: exact keys in a JSON array, or null keys with an inclusive
  scheme ordinal interval. The primary key and reference-order index serve
  the two seeks. Returns full native ranges, superscriptions, notes and
  explicit gaps in native order with exact registered object/header metadata.
  Use the same projection with `dependencies_only=1` for warm validation;
  cold reads set it to zero. Batch only the missed references for full reads.
- `EXACT_KEY`: a JSON array of normalized requests, each with its selected
  scope, generation and basis, the namespace fields above, key, capability,
  after_ordinal and limit. Count all
  matching active pages before paging. Each result includes namespace coverage,
  explicit key gap (if any), incomplete row count, position count, matching row
  count and remaining row count even after the last page. Null ordinal is not
  a hit. Only selected pages/entries return payload and attributed range.
  Sum position counts across *disjoint eligible extents of the same namespace*,
  not across alternative analyses or duplicate attestations.
- `UNIT_LINKS` and `UNIT_MEMBERS`: seek reference-to-unit links
  and unit-to-ordered structural spans in the independent active scope.
  Structural references, direction, basis and participant roles remain the
  authoritative assertions; no text or word index rewrite. Assertions of kind
  `quotation`, `allusion`, `parallel` or `cross_reference` connect passages:
  Study reads every end of one linked to or found inside the requested account,
  and never treats it as the enclosing literary context. Link every covered
  reference of each end, so the connection is found from either side.
  `UNIT_OVERLAP` seeks intersecting structural spans by their checked
  target-book/ordinal interval, including smaller nested or overlapping units,
  without traversing links for each covered verse. Preserve their independent
  assertion identity, direction, roles, span order, levels and uncertainty;
  sharing source text does not merge their metadata.
- `UNIT_RANGES`: the normal literary-unit text read. Directly returns the
  checked ordered multi-value list of target-source shard ranges, each with
  object key, byte offset, length and digest. A contiguous unit spanning two
  chapter shards normally has two ranges per source, not one row per verse.
  Bind a distinct ordered JSON array of unit keys to retrieve outer and
  nested units' ranges together. Study (#177) groups their selected locators
  by exact immutable object and coverage: fetch a containing range once,
  reuse its verified bytes for nested ranges and verify each exact subrange
  digest before providing separately labelled unit metadata. Overlapping
  locators must not imply duplicate R2 requests or duplicate evidence;
  do not merge the attribution or uncertainty of independent units.
  Split only at shard boundaries, a real discontinuity, separately needed
  evidence or the verified range/byte limit. The native range carries exact
  attributed identity and explicit mapping/coverage. No scan or expansion of
  the target passage index on this read. Its only passage seek is the
  independently stored structural span identity.
  Preparation derives ranges when adding a unit or changing its covered text;
  independent later units do not change the text index. Stage against the
  checked assertion span and target scope generation/basis, with at least
  one generation inactive. Inserts for two already-selected generations and
  in-place locator updates are rejected. The existing checked scope selection
  exposes the matching complete projection; row count alone cannot publish it.
  A refresh stages a replacement generation on the changed side and reuses
  unchanged range bytes/digests and dependency IDs when checking its basis.
  Each checked span/target-basis group declares its complete range count;
  the read withholds the group unless all numbered ranges are present and
  eligible. Do not serve stale or incomplete projections; a missing projection is a
  reported unavailable extent, not an empty unit or a per-verse fallback.
  A checked missing/partial range carries the reason. Validate the complete
  declared span/source extent and range order before selecting it; the
  declarative checks do not prove source-byte completeness.
  Maintenance protects projected objects through `scope_reference`;
  reconcile and remove superseded projection references when no longer
  required under the normal staging/recovery retention policy.
- Object and scope cleanup seeks use the new object-reference, route scope and
  retirement indexes, not release membership.

Bind parameters only; callers use validated bounded request lists, positive
page limits and a byte budget. Start numeric cursors at -1 and text cursors
at the empty string; continue strictly after the last returned ordered tuple
(reference: native order, reference ordinal, key, role, piece; scope routes: source key, extent order, scope ID; key: page ordinal;
unit links: source, scope, reference, unit, piece; member: unit key, piece; unit overlaps: start ordinal, end ordinal, unit key, piece; unit ranges: request index, source key, span piece, target extent order, target scope, range piece).
For an interrupted key page also retain the tuple offset. Preserve query,
scope/generation, basis and all relevant active dependencies in continuation.
Discover applicable scopes before each coherent read and verify they and the
basis did not change before combining statements; on a relevant change,
retry within bounds or report unavailable rather than continue mixed data.
Never use OFFSET or interpret a missing scope/basis as an empty result.
Use a bounded look-ahead or the remaining count for explicit continuation;
never silently truncate a scope list or key. Verify exact range and header
digests before use. Actual D1 query plans, limits, cost and size follow #179. In particular,
measure a long multi-chapter literary unit: row reads should scale with its
needed shard ranges and structural spans, not the number of covered verses.

### Amalgamated study aids

Use the existing exact-key table, with a scope for the lexicons and one for
morphology. The initial recipes bind TBESH/TBESG and TEHMC/TEGMC respectively.
Further admitted aids join these shared rows later as inputs of the same scope,
not as scopes of their own. Study also reads family `proper_name` (method
`proper-name-keys/1`, keyed by the complete disambiguated Strong tag) where a
scope offers it; no recipe prepares it yet.
A common R2 row stores a language and canonical group key plus dynamic source
columns, each containing its actual attributed articles and exact lookup keys.
One article is stored once, including separate homonyms. Strong base, extended
Strong, native article ID, Unicode lemma and grammar aliases index that same row;
a lookup may match more than one canonical group. Study filters articles by the
requested key, not by the aggregate row's anchor identity. The aggregate native
reference locates a derived row; cite each article's source revision and ID.
The existing namespace component set binds all contributing eligible originals;
withdrawal withholds shared rows and their objects until a checked replacement.
No per-source empty cells or absence records. Stable language/key hash buckets
allow unaffected immutable shards to be reused. The anchor is an admitted
component of the logical scope, not a new source admission; the stable method
is distinct from the receipt's exact input basis. Replacing/withdrawing the
anchor requires a checked replacement scope basis under Control (#176).

### Source-entry discovery

Commentary and background use the same exact-key entry branch, not a new index.
Each independent source extent declares family/capability `commentary` or
`background`, method `source-entry-keys/1`, with its source language and checked
extent. For plain source entries the initial method uses the existing as-written
word rule (including case); each exact word and native entry ID (with the `entry:` prefix) points to the
same verified `plain-text/1` native range. One entry appears at most once per
key, in source-native order. The adapter supplies full attributed native context,
not an extracted inference. Entry IDs permit direct reopening of the cited range;
the returned digest distinguishes changed wording. A reader-reference route,
where supplied, remains independent. No new source is admitted by this format.
