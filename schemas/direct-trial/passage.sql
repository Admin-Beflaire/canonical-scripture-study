-- Read all requested anchors for applicable active Bible scopes in one statement.
-- :references is a JSON array of full keys. A null source_id means all applicable texts.
SELECT p.*, o.r2_key, o.input_revision, o.adapter_version,
       o.header_length, o.header_digest, s.source_id, s.current_revision,
       src.source_key, src.attribution_json, src.format
FROM book_route b
JOIN scope s ON s.id = b.scope_id AND s.active_generation = b.generation
JOIN source src ON src.id = s.source_id AND src.kind = 'bible'
JOIN passage p ON p.scope_id = s.id AND p.generation = s.active_generation
  AND p.scheme = b.scheme AND p.reference_key IN (SELECT value FROM json_each(:references))
LEFT JOIN object o ON o.id = p.object_id AND o.scope_id = p.scope_id
WHERE b.scheme = :scheme AND b.book_alias = :book
  AND s.availability = 'available'
  AND (:source_id IS NULL OR s.source_id = :source_id)
  AND (p.role = 'word_lines' OR (:include_notes = 1 AND p.role = 'notes'))
ORDER BY s.source_id, p.native_order, p.piece;
