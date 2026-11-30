-- The books each source holds in a release (P14), so Study reads only the sources that hold a
-- requested book. A third trigger on the same selection update stores one
-- release_index_summary row per release and source with capability 'books': the sorted list
-- of book codes from two places, so a book is listed when either shows it:
--   - the native book codes of the source's selected text (the book part, before the first
--     '.', of each native unit ID that its coverage lists or that the first segment of one of
--     its selected spans names, verse parts included), so every book whose native text the
--     checked-mapping fallback can return is listed, also with partial or no reader mapping;
--   - the reader-scheme book IDs its selected reader-reference records name (the book_id of
--     each checked identity range, and the book part of each explicit link's reader_ref).
-- Every source with selected text ('source_context' coverage) gets a row, an empty list when
-- neither place names a book, so in a release with lists the lists name every source a
-- passage can be read from. Each part first picks the selected releases that have no lists
-- yet and reads only their outputs, so a release that already has its lists (the previous
-- release, which got them when it was current) is not read again. A source without a 'books' row is read
-- as before.
-- The index lets a read find one capability's rows of a release (the 'books' and
-- 'passage_lookup' rows) without visiting every source's summary rows.
CREATE INDEX release_index_summary_capability ON release_index_summary(release_id, capability);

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
      WHERE ro.release_id IN (SELECT r.id FROM (SELECT NEW.current_release_id AS id UNION SELECT NEW.previous_release_id) r
        WHERE NOT EXISTS (SELECT 1 FROM release_index_summary i WHERE i.release_id = r.id AND i.capability = 'books'))
      UNION
      SELECT ro.release_id, c.source_revision_id,
        CASE WHEN instr(u.value, '.') > 0 THEN substr(u.value, 1, instr(u.value, '.') - 1) ELSE u.value END
      FROM release_outputs ro
      JOIN coverage c ON c.output_id = ro.output_id AND c.capability = 'source_context'
      CROSS JOIN json_each(c.native_extent_json, '$.unit_ids') u
      WHERE ro.release_id IN (SELECT r.id FROM (SELECT NEW.current_release_id AS id UNION SELECT NEW.previous_release_id) r
        WHERE NOT EXISTS (SELECT 1 FROM release_index_summary i WHERE i.release_id = r.id AND i.capability = 'books'))
      UNION
      SELECT ro.release_id, n.source_revision_id,
        CASE WHEN instr(json_extract(n.segments_json, '$[0].unit_id'), '.') > 0
          THEN substr(json_extract(n.segments_json, '$[0].unit_id'), 1,
            instr(json_extract(n.segments_json, '$[0].unit_id'), '.') - 1)
          ELSE json_extract(n.segments_json, '$[0].unit_id') END
      FROM release_outputs ro
      JOIN native_spans n ON n.output_id = ro.output_id
      WHERE ro.release_id IN (SELECT r.id FROM (SELECT NEW.current_release_id AS id UNION SELECT NEW.previous_release_id) r
        WHERE NOT EXISTS (SELECT 1 FROM release_index_summary i WHERE i.release_id = r.id AND i.capability = 'books'))
      UNION
      SELECT ro.release_id, b.source_revision_id, json_extract(rg.value, '$.book_id')
      FROM release_outputs ro
      JOIN reader_reference_bases b ON b.output_id = ro.output_id
      CROSS JOIN json_each(b.checked_extent_json, '$.ranges') rg
      WHERE ro.release_id IN (SELECT r.id FROM (SELECT NEW.current_release_id AS id UNION SELECT NEW.previous_release_id) r
        WHERE NOT EXISTS (SELECT 1 FROM release_index_summary i WHERE i.release_id = r.id AND i.capability = 'books'))
      UNION
      SELECT ro.release_id, l.source_revision_id,
        CASE WHEN instr(l.reader_ref, '.') > 0 THEN substr(l.reader_ref, 1, instr(l.reader_ref, '.') - 1) ELSE l.reader_ref END
      FROM release_outputs ro
      JOIN reader_reference_links l ON l.output_id = ro.output_id
      WHERE ro.release_id IN (SELECT r.id FROM (SELECT NEW.current_release_id AS id UNION SELECT NEW.previous_release_id) r
        WHERE NOT EXISTS (SELECT 1 FROM release_index_summary i WHERE i.release_id = r.id AND i.capability = 'books'))
    )
    WHERE book IS NULL OR (typeof(book) = 'text' AND length(book) > 0)
    ORDER BY release_id, source_revision_id, book
  )
  GROUP BY release_id, source_revision_id;
END;

-- Store the lists of the releases selected now. The update changes nothing in the selection;
-- it only fires the triggers, which keep the rows they already stored.
UPDATE release_selection SET current_release_id = current_release_id;
