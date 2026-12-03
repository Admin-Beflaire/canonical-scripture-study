-- P15-0a: each summary family is written atomically when selected. Existing rows prove
-- that family was computed; cleanup removes all summary rows with release membership.
-- A family with no rows has no marker and is eligible on selection, as before.
DROP TRIGGER release_index_summary_on_selection;
CREATE TRIGGER release_index_summary_on_selection AFTER UPDATE OF current_release_id, previous_release_id ON release_selection
BEGIN
  INSERT OR IGNORE INTO release_index_summary(release_id, source_revision_id, capability, has_routing, outputs_json)
  SELECT ro.release_id, c.source_revision_id, c.capability, MAX(routed.output_key IS NOT NULL),
    json_group_array(json_object(
      'id', c.output_id,
      'key', routed.output_key,
      'state', c.state,
      'method', c.method_version,
      'limitation', c.limitation,
      'index_artifact', c.index_artifact_id,
      'first', json_extract(c.native_extent_json, '$.order_range[0]'),
      'last', json_extract(c.native_extent_json, '$.order_range[1]'),
      'routable', CASE WHEN typeof(json_extract(c.native_extent_json, '$.order_range[0]')) = 'integer'
        AND typeof(json_extract(c.native_extent_json, '$.order_range[1]')) = 'integer'
        AND json_extract(c.native_extent_json, '$.order_range[0]') >= 0
        AND json_extract(c.native_extent_json, '$.order_range[1]') >= json_extract(c.native_extent_json, '$.order_range[0]')
        AND json_extract(c.native_extent_json, '$.order_range[1]') <= 9007199254740991 THEN 1 ELSE 0 END,
      'first_unit', json_extract(c.native_extent_json, '$.unit_ids[0]'),
      'last_unit', json_extract(c.native_extent_json, '$.unit_ids[#-1]'),
      'units', json_array_length(c.native_extent_json, '$.unit_ids'),
      'rule', json_extract(p.parameters_json, '$.normalization_rule')))
  FROM release_outputs ro
  JOIN prepared_outputs p ON p.id = ro.output_id AND p.kind IN ('source_search', 'word_index')
  JOIN coverage c ON c.output_id = ro.output_id
  LEFT JOIN index_routes routed ON routed.output_id = ro.output_id
  WHERE ro.release_id IN (SELECT value FROM json_each(json_array(NEW.current_release_id, NEW.previous_release_id)) AS selected
        WHERE value IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM release_index_summary s WHERE s.release_id = selected.value AND s.capability NOT IN ('books', 'passage_lookup')))
  GROUP BY ro.release_id, c.source_revision_id, c.capability;
END;

DROP TRIGGER release_passage_lookup_summary_on_selection;
CREATE TRIGGER release_passage_lookup_summary_on_selection AFTER UPDATE OF current_release_id, previous_release_id ON release_selection
BEGIN
  INSERT OR IGNORE INTO release_index_summary(release_id, source_revision_id, capability, has_routing, outputs_json)
  SELECT ro.release_id, json_extract(p.native_extent_json, '$.source_revision_id'), 'passage_lookup', 0,
    json_group_array(json_object(
      'id', p.id,
      'first', json_extract(p.native_extent_json, '$.reader_order_range[0]'),
      'last', json_extract(p.native_extent_json, '$.reader_order_range[1]')))
  FROM release_outputs ro
  JOIN prepared_outputs p ON p.id = ro.output_id AND p.kind = 'passage_lookup'
  WHERE ro.release_id IN (SELECT value FROM json_each(json_array(NEW.current_release_id, NEW.previous_release_id)) AS selected
        WHERE value IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM release_index_summary s WHERE s.release_id = selected.value AND s.capability = 'passage_lookup'))
  GROUP BY ro.release_id, json_extract(p.native_extent_json, '$.source_revision_id');
END;

DROP TRIGGER release_books_summary_on_selection;
CREATE TRIGGER release_books_summary_on_selection AFTER UPDATE OF current_release_id, previous_release_id ON release_selection
BEGIN
  INSERT OR IGNORE INTO release_index_summary(release_id, source_revision_id, capability, has_routing, outputs_json)
  SELECT release_id, source_revision_id, 'books', 0,
    json_group_array(book) FILTER (WHERE book IS NOT NULL)
  FROM (
    SELECT release_id, source_revision_id, book FROM (
      SELECT ro.release_id, c.source_revision_id, NULL AS book
      FROM release_outputs ro
      JOIN coverage c ON c.output_id = ro.output_id AND c.capability = 'source_context'
      WHERE ro.release_id IN (SELECT value FROM json_each(json_array(NEW.current_release_id, NEW.previous_release_id)) AS selected
        WHERE value IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM release_index_summary s WHERE s.release_id = selected.value AND s.capability = 'books'))
      UNION
      SELECT ro.release_id, c.source_revision_id,
        CASE WHEN instr(u.value, '.') > 0 THEN substr(u.value, 1, instr(u.value, '.') - 1) ELSE u.value END
      FROM release_outputs ro
      JOIN coverage c ON c.output_id = ro.output_id AND c.capability = 'source_context'
      CROSS JOIN json_each(c.native_extent_json, '$.unit_ids') u
      WHERE ro.release_id IN (SELECT value FROM json_each(json_array(NEW.current_release_id, NEW.previous_release_id)) AS selected
        WHERE value IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM release_index_summary s WHERE s.release_id = selected.value AND s.capability = 'books'))
      UNION
      SELECT ro.release_id, b.source_revision_id, json_extract(rg.value, '$.book_id')
      FROM release_outputs ro
      JOIN reader_reference_bases b ON b.output_id = ro.output_id
      CROSS JOIN json_each(b.checked_extent_json, '$.ranges') rg
      WHERE ro.release_id IN (SELECT value FROM json_each(json_array(NEW.current_release_id, NEW.previous_release_id)) AS selected
        WHERE value IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM release_index_summary s WHERE s.release_id = selected.value AND s.capability = 'books'))
      UNION
      SELECT ro.release_id, l.source_revision_id,
        CASE WHEN instr(l.reader_ref, '.') > 0 THEN substr(l.reader_ref, 1, instr(l.reader_ref, '.') - 1) ELSE l.reader_ref END
      FROM release_outputs ro
      JOIN reader_reference_links l ON l.output_id = ro.output_id
      WHERE ro.release_id IN (SELECT value FROM json_each(json_array(NEW.current_release_id, NEW.previous_release_id)) AS selected
        WHERE value IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM release_index_summary s WHERE s.release_id = selected.value AND s.capability = 'books'))
    )
    WHERE book IS NULL OR (typeof(book) = 'text' AND length(book) > 0)
    ORDER BY release_id, source_revision_id, book
  )
  GROUP BY release_id, source_revision_id;
END;
