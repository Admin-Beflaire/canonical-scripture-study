-- Resolve applicable active scopes before seeking their records.
-- A NULL book selects all eligible extents (e.g. a lexicon or corpus search).
WITH routed AS (
  SELECT g.*, r.coverage_state AS route_state, r.gap_reason AS route_gap,
    r.dependency_id AS route_dependency
  FROM active_book_route r JOIN active_scope g
    ON g.scope_id = r.scope_id AND g.generation = r.generation
  WHERE r.scheme = :scheme AND r.book_alias = :book
  UNION ALL
  SELECT g.*, NULL, NULL, NULL FROM active_scope g WHERE :book IS NULL
)
-- Namespace coverage is returned only by the eligibility-aware exact-key seek.
SELECT g.scope_id, g.source_id, g.native_scope, g.generation, g.component_id,
  g.source_revision_id, g.reader_scheme_version, g.coordinate_version, g.format,
  g.basis_digest, g.capabilities_json, json_remove(g.coverage_json, '$.exact_keys') AS coverage_json,
  g.coverage_state, g.gap_reason, g.route_state, g.route_gap, g.route_dependency,
  s.source_key, s.native_scheme, s.kind, s.attribution_json,
  v.extent_order,
  EXISTS (SELECT 1 FROM json_each(g.capabilities_json)
    WHERE value = :capability) AS capability_supported
FROM routed g JOIN source s ON s.id = g.source_id
JOIN scope_generation v ON v.scope_id = g.scope_id AND v.generation = g.generation
WHERE (:source_id IS NULL OR g.source_id = :source_id)
  AND EXISTS (SELECT 1 FROM json_each(s.languages_json) WHERE value = :language)
  AND (s.source_key, v.extent_order, g.scope_id)
    > (:after_source, :after_extent, :after_scope)
ORDER BY s.source_key, v.extent_order, g.scope_id
LIMIT :limit;
