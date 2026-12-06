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
LIMIT :limit;
