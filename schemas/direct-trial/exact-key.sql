-- Exact lookup: one family/key in applicable active scopes; count before page limit.
-- Filter optional scope/source/native book before matching keys.
WITH eligible AS (
  SELECT id, active_generation, source_id, current_revision
  FROM scope
  WHERE availability = 'available'
    AND (:scope_id IS NULL OR id = :scope_id)
    AND (:source_id IS NULL OR source_id = :source_id)
    AND (:native_scope IS NULL OR native_scope = :native_scope)
), counts AS (
  SELECT k.scope_id, SUM(k.hit_count) AS scope_hit_count
  FROM eligible s JOIN exact_key k ON k.scope_id = s.id AND k.generation = s.active_generation
  WHERE k.family = :family AND k.language = :language AND k.key = :key
    AND k.kind = 'positions'
  GROUP BY k.scope_id
), pages AS (
  SELECT k.scope_id, k.generation, k.family, k.language, k.key, k.ordinal,
         s.source_id, s.current_revision
  FROM eligible s JOIN exact_key k ON k.scope_id = s.id AND k.generation = s.active_generation
  WHERE k.family = :family AND k.language = :language AND k.key = :key
    AND (k.scope_id > :after_scope OR (k.scope_id = :after_scope AND k.ordinal > :after_ordinal))
  ORDER BY k.scope_id, k.ordinal LIMIT :page_size
)
SELECT k.*, p.source_id, p.current_revision, c.scope_hit_count,
       o.r2_key, o.input_revision, o.header_length, o.header_digest
FROM pages p JOIN exact_key k ON k.scope_id = p.scope_id AND k.generation = p.generation
  AND k.family = p.family AND k.language = p.language AND k.key = p.key AND k.ordinal = p.ordinal
LEFT JOIN counts c ON c.scope_id = k.scope_id
LEFT JOIN object o ON o.id = k.object_id AND o.scope_id = k.scope_id
ORDER BY k.scope_id, k.ordinal;
