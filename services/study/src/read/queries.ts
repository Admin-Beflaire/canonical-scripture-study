/** The fixed, parameterized statements of the direct serving model: the one source of this
 *  SQL for Study and for the schema tests. Named parameters are `:name`. See README.md. */

export const ROUTES = `
-- Resolve applicable active scopes before seeking their records.
-- A NULL book selects all eligible extents (e.g. a lexicon or corpus search).
WITH routed AS (
  SELECT g.*, MIN(r.book_alias) AS route_alias, r.coverage_state AS route_state,
    r.gap_reason AS route_gap, r.dependency_id AS route_dependency
  FROM json_each(:books) b CROSS JOIN active_book_route r JOIN active_scope g
    ON g.scope_id = r.scope_id AND g.generation = r.generation
  WHERE r.scheme = :scheme AND r.book_alias = b.value
  GROUP BY g.scope_id
  UNION ALL
  SELECT g.*, NULL, NULL, NULL, NULL FROM active_scope g WHERE :books IS NULL
)
-- Namespace coverage is returned only by the eligibility-aware exact-key seek.
SELECT g.scope_id, g.source_id, g.native_scope, g.generation, g.component_id,
  g.source_revision_id, g.reader_scheme_version, g.coordinate_version, g.format,
  g.basis_digest, g.capabilities_json, json_remove(g.coverage_json, '$.exact_keys') AS coverage_json,
  g.coverage_state, g.gap_reason, g.route_alias, g.route_state, g.route_gap, g.route_dependency,
  s.work_id, s.edition_id, s.textual_basis, s.source_key, s.native_scheme, s.kind, s.attribution_json, s.languages_json,
  v.extent_order,
  EXISTS (SELECT 1 FROM json_each(g.capabilities_json)
    WHERE value = :capability) AS capability_supported
FROM routed g JOIN source s ON s.id = g.source_id
JOIN scope_generation v ON v.scope_id = g.scope_id AND v.generation = g.generation
WHERE (:source_id IS NULL OR g.source_id = :source_id)
  AND (:kind IS NULL OR s.kind = :kind)
  AND (:language IS NULL
    OR EXISTS (SELECT 1 FROM json_each(s.languages_json) WHERE value = :language))
  AND (NOT :supported_only OR EXISTS (
    SELECT 1 FROM json_each(g.capabilities_json) WHERE value = :capability))
  AND (s.source_key, v.extent_order, g.scope_id)
    > (:after_source, :after_extent, :after_scope)
ORDER BY s.source_key, v.extent_order, g.scope_id
LIMIT :limit
`;

export const REFERENCE = `
-- Bind one routed scope and either exact reference keys or an ordinal interval.
-- Use native order (not reader order) within the requested scope.
WITH routed AS MATERIALIZED (
  SELECT g.scope_id, g.generation, g.basis_digest, r.scheme
  FROM active_book_route r JOIN active_scope g
    ON g.scope_id = r.scope_id AND g.generation = r.generation
  WHERE r.scheme = :scheme AND r.book_alias = :book
    AND g.scope_id = :scope_id AND g.generation = :generation AND g.basis_digest = :basis
), hits AS (
  SELECT p.*, g.basis_digest FROM routed g CROSS JOIN active_passage p
  WHERE p.scope_id = g.scope_id AND p.generation = g.generation AND p.scheme = g.scheme
    AND :references IS NOT NULL AND p.reference_key IN (SELECT value FROM json_each(:references))
    AND p.role IN ('word_lines', 'superscription', 'notes', 'body')
  UNION ALL
  SELECT p.*, g.basis_digest FROM routed g CROSS JOIN active_passage p
  WHERE p.scope_id = g.scope_id AND p.generation = g.generation AND p.scheme = g.scheme
    AND :references IS NULL AND p.reference_ordinal BETWEEN :first_ordinal AND :last_ordinal
    AND p.role IN ('word_lines', 'superscription', 'notes', 'body')
), page AS MATERIALIZED (
  SELECT * FROM hits p
  WHERE (p.native_order, p.reference_ordinal, p.reference_key, p.role, p.piece)
    > (:after_native, :after_reference, :after_key, :after_role, :after_piece)
  ORDER BY p.native_order, p.reference_ordinal, p.reference_key, p.role, p.piece
  LIMIT :limit
)
SELECT p.scope_id, p.generation, p.component_id, p.scheme, p.reference_key, p.role,
  p.piece, p.reference_ordinal, p.native_order, p.coverage_state, p.gap_reason,
  p.mapping_state, p.dependency_id, p.basis_digest,
  CASE WHEN NOT :dependencies_only THEN p.native_ref_json END AS native_ref_json,
  CASE WHEN NOT :dependencies_only THEN p.mapped_ref_json END AS mapped_ref_json,
  CASE WHEN NOT :dependencies_only THEN p.mapping_basis END AS mapping_basis,
  CASE WHEN NOT :dependencies_only THEN p.object_id END AS object_id,
  CASE WHEN NOT :dependencies_only THEN p.byte_start END AS byte_start,
  CASE WHEN NOT :dependencies_only THEN p.byte_length END AS byte_length,
  CASE WHEN NOT :dependencies_only THEN p.sha256 END AS sha256,
  c.source_revision_id, c.attribution_json,
  o.object_key, o.format AS object_format, o.input_method_digest,
  o.byte_count, o.header_length, o.header_digest
FROM page p
LEFT JOIN eligible_component c ON NOT :dependencies_only AND c.id = p.component_id
LEFT JOIN object o ON NOT :dependencies_only AND o.id = p.object_id AND o.state = 'available'
ORDER BY p.native_order, p.reference_ordinal, p.reference_key, p.role, p.piece
`;

export const EXACT_KEY = `
-- An array of independently paged exact namespaces and keys, each bound to its own
-- active scope and basis, so one statement covers many books.
-- Namespace coverage depends on every declared input component, even with
-- no hits for this key. Withhold the namespace and all counts if any is ineligible.
-- Counts read matching eligible page metadata; only selected pages return their BLOB.
WITH requests AS MATERIALIZED (
  SELECT CAST(j.key AS INTEGER) AS request_index,
    json_extract(j.value, '$.scope_id') AS scope_id,
    json_extract(j.value, '$.generation') AS generation,
    json_extract(j.value, '$.basis') AS basis,
    json_extract(j.value, '$.family') AS family,
    json_extract(j.value, '$.language') AS language,
    json_extract(j.value, '$.key') AS key,
    json_extract(j.value, '$.method_version') AS method_version,
    json_extract(j.value, '$.capability') AS capability,
    json_extract(j.value, '$.after_ordinal') AS after_ordinal,
    json_extract(j.value, '$.limit') AS page_limit
  FROM json_each(:requests) j
), selected AS MATERIALIZED (
  SELECT r.*, g.basis_digest,
    (SELECT j.value FROM json_each(g.coverage_json, '$.exact_keys') j
      WHERE json_extract(j.value, '$.family') = r.family
        AND json_extract(j.value, '$.language') = r.language
        AND json_extract(j.value, '$.method_version') = r.method_version
        AND json_type(j.value, '$.component_ids') = 'array'
        AND json_array_length(j.value, '$.component_ids') > 0
        AND NOT EXISTS (
          SELECT 1 FROM json_each(j.value, '$.component_ids') d
          WHERE d.type <> 'text' OR NOT EXISTS (
            SELECT 1 FROM eligible_component c
            WHERE c.id = d.value))) AS namespace
  FROM requests r CROSS JOIN active_scope g JOIN source s ON s.id = g.source_id
  WHERE g.scope_id = r.scope_id AND g.generation = r.generation AND g.basis_digest = r.basis
    AND EXISTS (SELECT 1 FROM json_each(s.languages_json) WHERE value = r.language)
    AND EXISTS (SELECT 1 FROM json_each(g.capabilities_json) WHERE value = r.capability)
), matched AS MATERIALIZED (
  SELECT s.request_index, s.after_ordinal, s.page_limit, k.ordinal,
    k.hit_count, k.kind, k.coverage_state
  FROM selected s CROSS JOIN active_exact_key k
  WHERE s.namespace IS NOT NULL AND k.scope_id = s.scope_id AND k.generation = s.generation
    AND k.family = s.family AND k.language = s.language AND k.key = s.key
    AND k.method_version = s.method_version
), counts AS (
  SELECT request_index, SUM(COALESCE(hit_count, 0)) AS position_count,
    COUNT(*) AS matching_rows,
    SUM(CASE WHEN ordinal > after_ordinal THEN 1 ELSE 0 END) AS remaining_rows,
    MAX(CASE WHEN kind = 'gap' THEN coverage_state END) AS key_gap,
    SUM(CASE WHEN coverage_state <> 'available' AND coverage_state <> 'known_empty'
      THEN 1 ELSE 0 END) AS incomplete_rows
  FROM matched GROUP BY request_index
), pages AS (
  SELECT m.*, ROW_NUMBER() OVER (PARTITION BY request_index ORDER BY ordinal) AS page_row
  FROM matched m WHERE ordinal > after_ordinal
)
SELECT s.request_index, s.scope_id, s.generation, s.basis_digest,
  s.family, s.language, s.key, s.method_version,
  s.namespace, t.key_gap,
  CASE WHEN s.namespace IS NOT NULL THEN COALESCE(t.position_count, 0) END AS position_count,
  CASE WHEN s.namespace IS NOT NULL THEN COALESCE(t.matching_rows, 0) END AS matching_rows,
  CASE WHEN s.namespace IS NOT NULL THEN COALESCE(t.remaining_rows, 0) END AS remaining_rows,
  CASE WHEN s.namespace IS NOT NULL THEN COALESCE(t.incomplete_rows, 0) END AS incomplete_rows,
  k.ordinal, k.kind, k.coverage_state, k.gap_reason, k.hit_count, k.positions,
  k.native_ref_json, k.object_id, k.byte_start, k.byte_length, k.sha256, k.dependency_id,
  c.source_revision_id, c.attribution_json,
  o.object_key, o.format AS object_format, o.input_method_digest,
  o.byte_count, o.header_length, o.header_digest
FROM selected s LEFT JOIN counts t ON t.request_index = s.request_index
LEFT JOIN pages p ON p.request_index = s.request_index AND p.page_row <= s.page_limit
LEFT JOIN active_exact_key k ON k.scope_id = s.scope_id AND k.generation = s.generation
  AND k.family = s.family AND k.language = s.language AND k.key = s.key
  AND k.method_version = s.method_version AND k.ordinal = p.ordinal
LEFT JOIN eligible_component c ON c.id = k.component_id
LEFT JOIN object o ON o.id = k.object_id AND o.state = 'available'
ORDER BY s.request_index, k.ordinal
`;

export const UNIT_LINKS = `
-- Reference -> independently published assertion. No text generation dependency.
SELECT p.*, u.kind, u.direction, u.level, u.basis_json, u.uncertainty,
  u.coverage_state AS unit_coverage, u.dependency_id AS unit_dependency,
  g.basis_digest, s.source_key
FROM active_book_route r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN source s ON s.id = g.source_id
JOIN active_passage p
  ON p.scope_id = g.scope_id AND p.generation = g.generation AND p.scheme = r.scheme
JOIN active_literary_unit u
  ON u.scope_id = p.scope_id AND u.generation = p.generation AND u.unit_key = p.unit_key
WHERE r.scheme = :scheme AND r.book_alias = :book
  AND g.scope_id = :scope_id AND g.generation = :generation AND g.basis_digest = :basis
  AND p.reference_key IN (SELECT value FROM json_each(:references))
  AND p.role = 'unit_link'
  AND (s.source_key, g.scope_id, p.reference_key, p.unit_key, p.piece)
    > (:after_source, :after_scope, :after_key, :after_unit, :after_piece)
ORDER BY s.source_key, g.scope_id, p.reference_key, p.unit_key, p.piece
LIMIT :limit
`;

export const UNIT_MEMBERS = `
-- Assertions -> their ordered member spans (structure metadata, not text expansion).
-- Use UNIT_RANGES for the corresponding direct serving locators.
SELECT p.*, u.kind, u.direction, u.level, u.basis_json, u.uncertainty,
  u.native_ref_json AS assertion_reference, u.dependency_id AS unit_dependency,
  u.object_id AS evidence_object, u.byte_start AS evidence_start,
  u.byte_length AS evidence_length, u.sha256 AS evidence_digest,
  g.basis_digest, c.source_revision_id, c.attribution_json,
  o.object_key, o.format AS object_format, o.input_method_digest,
  o.byte_count, o.header_length, o.header_digest
FROM active_literary_unit u JOIN active_scope g
  ON g.scope_id = u.scope_id AND g.generation = u.generation
JOIN active_passage p
  ON p.scope_id = u.scope_id AND p.generation = u.generation AND p.unit_key = u.unit_key
JOIN eligible_component c ON c.id = u.component_id
LEFT JOIN object o ON o.id = u.object_id AND o.state = 'available'
WHERE u.scope_id = :scope_id AND u.generation = :generation AND g.basis_digest = :basis
  AND u.unit_key IN (SELECT value FROM json_each(:unit_keys))
  AND p.role = 'unit_span' AND p.unit_key <> ''
  AND (p.unit_key, p.piece) > (:after_unit, :after_piece)
ORDER BY p.unit_key, p.piece
LIMIT :limit
`;

export const UNIT_OVERLAP = `
-- Discover all overlapping spans, including nested units, by structural
-- ordinals alone. One bounded result row per assertion span, not per verse.
SELECT p.*, u.kind, u.direction, u.level, u.basis_json, u.uncertainty,
  u.native_ref_json AS assertion_reference, u.dependency_id AS unit_dependency,
  g.basis_digest, c.source_revision_id, c.attribution_json
FROM active_scope g
CROSS JOIN passage p INDEXED BY unit_span_overlap
JOIN active_literary_unit u
  ON u.scope_id = p.scope_id AND u.generation = p.generation AND u.unit_key = p.unit_key
  AND u.component_id = p.component_id
JOIN eligible_component c ON c.id = u.component_id
WHERE g.scope_id = :scope_id AND g.generation = :generation AND g.basis_digest = :basis
  AND p.scope_id = g.scope_id AND p.generation = g.generation AND p.role = 'unit_span'
  AND p.target_scheme = :scheme AND p.target_book = :book
  AND p.target_start_ordinal <= :last_ordinal AND p.target_end_ordinal >= :first_ordinal
  AND (:target_source_id IS NULL OR p.target_source_id IS NULL
    OR p.target_source_id = :target_source_id)
  AND (p.target_start_ordinal, p.target_end_ordinal, p.unit_key, p.piece)
    > (:after_start, :after_end, :after_unit, :after_piece)
ORDER BY p.target_start_ordinal, p.target_end_ordinal, p.unit_key, p.piece
LIMIT :limit
`;

export const UNIT_RANGES = `
-- Direct unit -> checked text ranges. The only passage seek is the
-- independently stored unit_span; never expand the target verse index.
WITH requests AS MATERIALIZED (
  SELECT CAST(j.key AS INTEGER) AS request_index, j.value AS unit_key
  FROM json_each(:unit_keys) j
), targets AS MATERIALIZED (
  SELECT q.request_index, u.scope_id, u.generation, u.unit_key, g.basis_digest AS unit_basis,
    p.piece AS span_piece, p.dependency_id AS span_dependency_id,
    p.target_scheme, p.target_book, p.target_start, p.target_end,
    p.participant_role, p.mapping_state AS span_mapping_state,
    t.scope_id AS target_scope_id, t.generation AS target_generation,
    t.basis_digest AS target_basis_digest, t.source_id AS target_source_id,
    s.source_key, v.extent_order, b.coverage_state AS route_coverage,
    EXISTS (SELECT 1 FROM json_each(t.capabilities_json) WHERE value = :capability)
      AS capability_supported
  FROM requests q CROSS JOIN active_literary_unit u
  JOIN active_scope g ON g.scope_id = u.scope_id AND g.generation = u.generation
  CROSS JOIN passage p INDEXED BY scope_unit_span
  CROSS JOIN book_route b
  JOIN active_scope t ON t.scope_id = b.scope_id AND t.generation = b.generation
  JOIN source s ON s.id = t.source_id
  JOIN scope_generation v ON v.scope_id = t.scope_id AND v.generation = t.generation
  WHERE u.scope_id = :scope_id AND u.generation = :generation AND g.basis_digest = :basis
    AND u.unit_key = q.unit_key
    AND p.scope_id = u.scope_id AND p.generation = u.generation AND p.unit_key = u.unit_key
    AND p.role = 'unit_span' AND p.component_id = u.component_id
    AND b.scheme = p.target_scheme AND b.book_alias = p.target_book
    AND (p.target_source_id IS NULL OR p.target_source_id = t.source_id)
    AND (:target_source_id IS NULL OR t.source_id = :target_source_id)
    AND s.kind IN ('bible', 'translation')
    AND (:language IS NULL
      OR EXISTS (SELECT 1 FROM json_each(s.languages_json) WHERE value = :language))
), matched AS MATERIALIZED (
  SELECT t.scope_id, t.generation, t.unit_key, t.span_piece, t.span_dependency_id,
    t.target_scope_id, t.target_generation, t.target_basis_digest, r.range_piece,
    r.range_count, r.native_ref_json, r.mapping_state, r.mapping_basis,
    r.coverage_state, r.gap_reason, r.component_id, r.object_id, r.byte_start,
    r.byte_length, r.sha256, r.dependency_id,
    COUNT(*) OVER basis AS actual_count,
    MIN(r.range_count) OVER basis AS min_count,
    MAX(r.range_count) OVER basis AS max_count
  FROM targets t CROSS JOIN unit_text_range r
  WHERE r.scope_id = t.scope_id AND r.generation = t.generation
    AND r.unit_key = t.unit_key AND r.span_piece = t.span_piece
    AND r.span_dependency_id = t.span_dependency_id
    AND r.target_scope_id = t.target_scope_id AND r.target_generation = t.target_generation
    AND r.target_basis_digest = t.target_basis_digest AND t.capability_supported = 1
    AND EXISTS (SELECT 1 FROM eligible_component c WHERE c.id = r.component_id
      AND c.source_id = t.target_source_id)
    AND (r.object_id IS NULL OR EXISTS (
      SELECT 1 FROM object o WHERE o.id = r.object_id AND o.state = 'available'))
  WINDOW basis AS (PARTITION BY t.scope_id, t.generation, t.unit_key, t.span_piece,
    t.span_dependency_id, t.target_scope_id, t.target_generation, t.target_basis_digest)
)
SELECT t.*, COALESCE(r.range_piece, -1) AS range_piece, r.range_count,
  r.native_ref_json, r.mapping_state, r.mapping_basis,
  COALESCE(r.coverage_state, 'unresolved') AS coverage_state,
  CASE WHEN r.range_piece IS NULL THEN 'Direct unit range is unavailable'
    ELSE r.gap_reason END AS gap_reason,
  r.component_id, r.object_id, r.byte_start, r.byte_length, r.sha256, r.dependency_id,
  c.source_revision_id, c.attribution_json,
  o.object_key, o.format AS object_format, o.input_method_digest,
  o.byte_count, o.header_length, o.header_digest
FROM targets t
LEFT JOIN matched r ON r.scope_id = t.scope_id AND r.generation = t.generation
  AND r.unit_key = t.unit_key AND r.span_piece = t.span_piece
  AND r.span_dependency_id = t.span_dependency_id
  AND r.target_scope_id = t.target_scope_id AND r.target_generation = t.target_generation
  AND r.target_basis_digest = t.target_basis_digest
  AND r.min_count = r.max_count AND r.actual_count = r.range_count
LEFT JOIN eligible_component c ON c.id = r.component_id
LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
WHERE (t.request_index, t.source_key, t.span_piece, t.extent_order, t.target_scope_id, COALESCE(r.range_piece, -1))
    > (:after_request, :after_source, :after_span, :after_extent, :after_scope, :after_range)
ORDER BY t.request_index, t.source_key, t.span_piece, t.extent_order, t.target_scope_id, range_piece
LIMIT :limit
`;

export const SOURCE_ROUTES = `
-- One named source revision in its own numbering (inspection and citation reopening).
SELECT g.scope_id, g.source_id, g.native_scope, g.generation, g.component_id,
  g.source_revision_id, g.reader_scheme_version, g.coordinate_version, g.format,
  g.basis_digest, g.capabilities_json, g.coverage_state, g.gap_reason,
  r.book_alias AS route_alias, r.coverage_state AS route_state, r.gap_reason AS route_gap,
  s.work_id, s.edition_id, s.textual_basis, s.source_key, s.kind, s.attribution_json, s.languages_json,
  1 AS capability_supported
FROM active_scope g CROSS JOIN json_each(:books) b CROSS JOIN book_route r
JOIN source s ON s.id = g.source_id
WHERE g.source_revision_id = :revision AND r.scheme = g.coordinate_version
  AND r.book_alias = b.value AND r.scope_id = g.scope_id AND r.generation = g.generation
ORDER BY g.scope_id, r.book_alias
`;

export const NATIVE_VERSES = `
-- Resolve search positions: verse rows by native ordinal, batched over scopes.
SELECT p.scope_id, p.reference_ordinal, p.reference_key, p.role, p.piece, p.native_ref_json,
  p.coverage_state, p.gap_reason, p.object_id, p.byte_start, p.byte_length, p.sha256,
  c.source_revision_id,
  o.object_key, o.format AS object_format, o.byte_count, o.header_length, o.header_digest
FROM json_each(:verses) q CROSS JOIN active_scope g CROSS JOIN active_passage p
LEFT JOIN eligible_component c ON c.id = p.component_id
LEFT JOIN object o ON o.id = p.object_id AND o.state = 'available'
WHERE g.scope_id = json_extract(q.value, '$[0]') AND g.basis_digest = json_extract(q.value, '$[1]')
  AND p.scope_id = g.scope_id AND p.generation = g.generation
  AND p.scheme = g.coordinate_version AND p.role IN ('word_lines', 'notes')
  AND p.reference_ordinal = json_extract(q.value, '$[2]')
ORDER BY p.scope_id, p.reference_ordinal, p.role, p.piece
`;

export const COMPONENTS = `
-- Attribution of the eligible components behind a shared source-attributed row.
SELECT id, source_revision_id, attribution_json FROM eligible_component
WHERE id IN (SELECT value FROM json_each(:ids))
`;

export const STATEMENT = `
-- The selected approved statement; its approval reference stays private.
SELECT t.scope_id, t.generation, g.basis_digest, t.name, t.version, t.scriptural_basis_json,
  t.object_id, t.byte_start, t.byte_length, t.sha256,
  o.object_key, o.format AS object_format, o.byte_count, o.header_length, o.header_digest
FROM active_scope_statement t
JOIN active_scope g ON g.scope_id = t.scope_id AND g.generation = t.generation
JOIN object o ON o.id = t.object_id AND o.state = 'available'
ORDER BY t.scope_id LIMIT 2
`;

export const PACKAGE_ENTRIES = `
-- Current entries of the packages on one subject; stale held entries are omitted by the view.
SELECT p.scope_id, p.generation, g.basis_digest, p.subject, e.ordinal, e.kind,
  e.target_scope_id, t.generation AS target_generation, t.basis_digest AS target_basis,
  e.native_ref_json, e.external_locator, e.attribution,
  (SELECT COUNT(*) FROM package_entry a
    WHERE a.scope_id = p.scope_id AND a.generation = p.generation) AS listed,
  (SELECT COUNT(*) FROM active_package_entry a
    WHERE a.scope_id = p.scope_id AND a.generation = p.generation) AS current
FROM active_scope_package p
JOIN active_scope g ON g.scope_id = p.scope_id AND g.generation = p.generation
LEFT JOIN active_package_entry e ON e.scope_id = p.scope_id AND e.generation = p.generation
LEFT JOIN active_scope t ON t.scope_id = e.target_scope_id
WHERE lower(p.subject) = lower(:subject)
  AND (p.scope_id, COALESCE(e.ordinal, -1)) > (:after_scope, :after_ordinal)
ORDER BY p.scope_id, e.ordinal LIMIT :limit
`;

export const BASIS = `
-- The current basis of every scope one request used.
SELECT scope_id, generation, basis_digest FROM active_scope
WHERE scope_id IN (SELECT value FROM json_each(:scopes))
`;
