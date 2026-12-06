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
    AND EXISTS (SELECT 1 FROM json_each(s.languages_json) WHERE value = :language)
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
LIMIT :limit;
