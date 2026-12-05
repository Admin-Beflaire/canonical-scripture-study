-- Independent literary scopes provide reference links, not copies of text locators.
-- Resolve all span members and their current target-text locators in one statement.
WITH linked AS MATERIALIZED (
  SELECT DISTINCT p.scope_id, p.generation, p.unit_key, s.source_id AS literary_source_id
  FROM book_route b CROSS JOIN scope s
  CROSS JOIN passage p INDEXED BY sqlite_autoindex_passage_1
  WHERE b.scheme = :scheme AND b.book_alias = :book
    AND s.id = b.scope_id AND s.active_generation = b.generation AND s.availability = 'available'
    AND p.scope_id = s.id AND p.generation = s.active_generation
    AND p.scheme = b.scheme AND p.reference_key = :reference AND p.role = 'unit_link'
), spans AS MATERIALIZED (
  SELECT u.*, p.piece AS span_order, p.target_scheme, p.target_book,
         p.target_start, p.target_end, p.participant_role,
         src.source_key AS literary_source_key, src.attribution_json AS literary_attribution_json
  FROM linked l CROSS JOIN literary_unit u
  CROSS JOIN passage p INDEXED BY passage_unit_span
  CROSS JOIN source src
  WHERE u.scope_id = l.scope_id AND u.generation = l.generation AND u.unit_key = l.unit_key
    AND p.scope_id = l.scope_id AND p.generation = l.generation
    AND p.unit_key = l.unit_key AND p.role = 'unit_span' AND src.id = l.literary_source_id
), target_books AS (
  SELECT DISTINCT target_scheme, target_book FROM spans
), text_routes AS MATERIALIZED (
  SELECT b.scheme, b.book_alias, s.id AS text_scope, s.active_generation AS text_generation,
         s.source_id, s.current_revision, src.source_key, src.attribution_json, src.format
  FROM target_books t CROSS JOIN book_route b CROSS JOIN scope s CROSS JOIN source src
  WHERE b.scheme = t.target_scheme AND b.book_alias = t.target_book
    AND s.id = b.scope_id AND s.active_generation = b.generation
    AND s.availability = 'available' AND src.id = s.source_id AND src.kind = 'bible'
    AND (:source_id IS NULL OR s.source_id = :source_id)
), bounds AS MATERIALIZED (
  SELECT sp.*, t.text_scope, t.text_generation, t.source_id, t.current_revision,
    t.source_key, t.attribution_json, t.format,
    -- Use the reference-key primary key, not the range-order index used below.
    -- Materialize these two seeks once per span and target scope, not once per returned verse.
    (SELECT MIN(p.reference_ordinal) FROM passage p INDEXED BY sqlite_autoindex_passage_1
     WHERE p.scope_id = t.text_scope AND p.generation = t.text_generation
       AND p.scheme = sp.target_scheme AND p.reference_key = sp.target_start
       AND p.role = 'word_lines') AS first_ordinal,
    (SELECT MAX(p.reference_ordinal) FROM passage p INDEXED BY sqlite_autoindex_passage_1
     WHERE p.scope_id = t.text_scope AND p.generation = t.text_generation
       AND p.scheme = sp.target_scheme AND p.reference_key = sp.target_end
       AND p.role = 'word_lines') AS last_ordinal
  FROM spans sp LEFT JOIN text_routes t ON t.scheme = sp.target_scheme
    AND t.book_alias = sp.target_book
)
SELECT b.*, p.reference_key AS text_reference, p.native_identity, p.native_order,
       p.piece AS text_piece, p.mapping_state, p.coverage_state, p.object_id,
       p.byte_start, p.byte_length, p.digest, o.r2_key, o.input_revision,
       o.adapter_version, o.header_length, o.header_digest,
       e.r2_key AS evidence_r2_key, e.input_revision AS evidence_input_revision,
       e.adapter_version AS evidence_adapter_version,
       e.header_length AS evidence_header_length, e.header_digest AS evidence_header_digest,
       CASE WHEN b.text_scope IS NULL THEN 'missing_scope'
            WHEN b.first_ordinal IS NULL OR b.last_ordinal IS NULL THEN 'missing_endpoint'
            WHEN b.first_ordinal > b.last_ordinal THEN 'invalid_span'
            WHEN p.reference_key IS NULL THEN 'unresolved'
            ELSE p.coverage_state END AS resolution
FROM bounds b
LEFT JOIN passage p INDEXED BY passage_reference_order
  ON p.scope_id = b.text_scope AND p.generation = b.text_generation
  AND p.scheme = b.target_scheme AND p.role = 'word_lines'
  AND p.reference_ordinal BETWEEN b.first_ordinal AND b.last_ordinal
LEFT JOIN object o ON o.id = p.object_id AND o.scope_id = p.scope_id
LEFT JOIN object e ON e.id = b.evidence_object_id AND e.scope_id = b.scope_id
ORDER BY b.scope_id, b.unit_key, b.span_order, b.text_scope, p.native_order, p.piece;
