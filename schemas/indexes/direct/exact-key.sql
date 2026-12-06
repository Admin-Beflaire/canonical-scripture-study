-- One routed scope, an array of independently paged exact namespaces and keys.
-- Namespace coverage depends on every declared input component, even with
-- no hits for this key. Withhold the namespace and all counts if any is ineligible.
-- Counts read matching eligible page metadata; only selected pages return their BLOB.
WITH requests AS MATERIALIZED (
  SELECT CAST(j.key AS INTEGER) AS request_index,
    json_extract(j.value, '$.family') AS family,
    json_extract(j.value, '$.language') AS language,
    json_extract(j.value, '$.key') AS key,
    json_extract(j.value, '$.method_version') AS method_version,
    json_extract(j.value, '$.qualifier_kind') AS qualifier_kind,
    json_extract(j.value, '$.qualifier_id') AS qualifier_id,
    json_extract(j.value, '$.capability') AS capability,
    json_extract(j.value, '$.after_ordinal') AS after_ordinal,
    json_extract(j.value, '$.limit') AS page_limit
  FROM json_each(:requests) j
), selected AS MATERIALIZED (
  SELECT r.*, g.scope_id, g.generation, g.basis_digest,
    (SELECT j.value FROM json_each(g.coverage_json, '$.exact_keys') j
      WHERE json_extract(j.value, '$.family') = r.family
        AND json_extract(j.value, '$.language') = r.language
        AND json_extract(j.value, '$.method_version') = r.method_version
        AND json_extract(j.value, '$.qualifier_kind') = r.qualifier_kind
        AND json_extract(j.value, '$.qualifier_id') = r.qualifier_id
        AND json_type(j.value, '$.component_ids') = 'array'
        AND json_array_length(j.value, '$.component_ids') > 0
        AND NOT EXISTS (
          SELECT 1 FROM json_each(j.value, '$.component_ids') d
          WHERE d.type <> 'text' OR NOT EXISTS (
            SELECT 1 FROM eligible_component c
            WHERE c.id = d.value AND c.source_id = g.source_id))) AS namespace
  FROM active_scope g JOIN source s ON s.id = g.source_id CROSS JOIN requests r
  WHERE g.scope_id = :scope_id AND g.generation = :generation AND g.basis_digest = :basis
    AND EXISTS (SELECT 1 FROM json_each(s.languages_json) WHERE value = r.language)
    AND EXISTS (SELECT 1 FROM json_each(g.capabilities_json) WHERE value = r.capability)
), matched AS MATERIALIZED (
  SELECT s.request_index, s.after_ordinal, s.page_limit, k.ordinal,
    k.hit_count, k.kind, k.coverage_state
  FROM selected s CROSS JOIN active_exact_key k
  WHERE s.namespace IS NOT NULL AND k.scope_id = s.scope_id AND k.generation = s.generation
    AND k.family = s.family AND k.language = s.language AND k.key = s.key
    AND k.method_version = s.method_version
    AND k.qualifier_kind = s.qualifier_kind AND k.qualifier_id = s.qualifier_id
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
  s.family, s.language, s.key, s.method_version, s.qualifier_kind, s.qualifier_id,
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
  AND k.method_version = s.method_version AND k.qualifier_kind = s.qualifier_kind
  AND k.qualifier_id = s.qualifier_id AND k.ordinal = p.ordinal
LEFT JOIN eligible_component c ON c.id = k.component_id
LEFT JOIN object o ON o.id = k.object_id AND o.state = 'available'
ORDER BY s.request_index, k.ordinal;
