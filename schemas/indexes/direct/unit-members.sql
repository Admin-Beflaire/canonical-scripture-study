-- Assertion -> ordered member spans. Resolve targets through reference.sql in ordinal mode using
-- the recorded scheme/book, numeric endpoints and optional target source.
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
  AND u.unit_key = :unit_key AND p.role = 'unit_span' AND p.unit_key <> ''
  AND p.piece > :after_piece
ORDER BY p.piece
LIMIT :limit;
