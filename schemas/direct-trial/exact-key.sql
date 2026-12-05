-- One request entry per family/key/language/capability, with an independent cursor and limit.
-- Select scopes first; CROSS JOIN makes matching primary-key seeks independent of ANALYZE.
WITH requests AS MATERIALIZED (
  SELECT CAST(j.key AS INTEGER) AS request_index,
         json_extract(j.value, '$.family') AS family,
         json_extract(j.value, '$.language') AS language,
         json_extract(j.value, '$.key') AS key,
         json_extract(j.value, '$.capability') AS capability,
         json_extract(j.value, '$.after_scope') AS after_scope,
         json_extract(j.value, '$.after_ordinal') AS after_ordinal,
         json_extract(j.value, '$.page_size') AS page_size
  FROM json_each(:requests) j
), routed AS MATERIALIZED (
  SELECT s.* FROM scope s WHERE :book IS NULL AND s.availability = 'available'
    AND (:scope_id IS NULL OR s.id = :scope_id)
    AND (:source_id IS NULL OR s.source_id = :source_id)
  UNION ALL
  SELECT s.* FROM book_route b CROSS JOIN scope s
  WHERE :book IS NOT NULL AND b.scheme = :scheme AND b.book_alias = :book
    AND s.id = b.scope_id AND s.active_generation = b.generation
    AND s.availability = 'available'
    AND (:scope_id IS NULL OR s.id = :scope_id)
    AND (:source_id IS NULL OR s.source_id = :source_id)
), eligible AS MATERIALIZED (
  SELECT r.*, s.id AS scope_id, s.active_generation, s.source_id, s.current_revision
  FROM requests r CROSS JOIN routed s CROSS JOIN source src
  WHERE src.id = s.source_id
    AND EXISTS (SELECT 1 FROM json_each(src.languages_json) WHERE value = r.language)
    AND EXISTS (SELECT 1 FROM json_each(s.capabilities_json) WHERE value = r.capability)
), hits AS MATERIALIZED (
  SELECT s.request_index, s.after_scope, s.after_ordinal, s.page_size,
         k.scope_id, k.generation, k.family, k.language, k.key, k.ordinal,
         k.kind, k.hit_count, s.source_id, s.current_revision
  FROM eligible s CROSS JOIN exact_key k
  WHERE k.scope_id = s.scope_id AND k.generation = s.active_generation
    AND k.family = s.family AND k.language = s.language AND k.key = s.key
), counts AS (
  SELECT request_index, scope_id, SUM(hit_count) AS scope_hit_count
  FROM hits WHERE kind = 'positions' GROUP BY request_index, scope_id
), request_counts AS (
  SELECT request_index, SUM(scope_hit_count) AS total_hit_count
  FROM counts GROUP BY request_index
), pages AS (
  SELECT h.*, ROW_NUMBER() OVER (
    PARTITION BY request_index ORDER BY scope_id, ordinal
  ) AS page_row
  FROM hits h
  WHERE h.scope_id > h.after_scope OR (h.scope_id = h.after_scope AND h.ordinal > h.after_ordinal)
)
SELECT k.*, p.request_index, p.source_id, p.current_revision, c.scope_hit_count, tc.total_hit_count,
       src.source_key, src.attribution_json, src.format,
       o.r2_key, o.input_revision, o.adapter_version, o.header_length, o.header_digest
FROM pages p CROSS JOIN exact_key k CROSS JOIN source src
LEFT JOIN counts c ON c.request_index = p.request_index AND c.scope_id = k.scope_id
LEFT JOIN request_counts tc ON tc.request_index = p.request_index
LEFT JOIN object o ON o.id = k.object_id AND o.scope_id = k.scope_id
WHERE p.page_row <= p.page_size AND k.scope_id = p.scope_id AND k.generation = p.generation
  AND k.family = p.family AND k.language = p.language AND k.key = p.key AND k.ordinal = p.ordinal
  AND src.id = p.source_id
ORDER BY p.request_index, k.scope_id, k.ordinal;
