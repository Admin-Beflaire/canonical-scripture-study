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
LIMIT :limit;
