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
ORDER BY p.native_order, p.reference_ordinal, p.reference_key, p.role, p.piece;
