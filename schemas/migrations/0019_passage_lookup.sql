-- Prepared passage lookup (P13, decisions 0024 and 0047): one row for each mapped target of a
-- reader anchor, or one gap row. Every column of a row is written in one insert; rows are
-- immutable. A lookup output covers whole chapters of one book of one source revision; its
-- prepared_outputs row has kind 'passage_lookup' and a native_extent_json with that
-- source_revision_id and reader_order_range [first, last]; every row lies inside that range. Text and notes stay where they are: span_id is always the complete native
-- verse, the key for its text and notes; mapped_span_id is the span the checked mapping names
-- (always the mapped part's own span for a part-verse; for a whole verse the verse itself or
-- the mapping's own span).
CREATE TABLE passage_lookup (
  output_id TEXT NOT NULL REFERENCES prepared_outputs(id),
  source_revision_id TEXT NOT NULL REFERENCES source_nodes(id),
  reader_scheme_version TEXT NOT NULL CHECK (length(reader_scheme_version) > 0),
  reader_order INTEGER NOT NULL CHECK (reader_order BETWEEN 0 AND 9007199254740991),
  role TEXT NOT NULL CHECK (role IN ('numbered_text','superscription')),
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 9007199254740991),
  reader_ref TEXT NOT NULL CHECK (length(reader_ref) > 0),
  native_ref TEXT CHECK (native_ref IS NULL OR length(native_ref) > 0),
  span_id TEXT,
  mapped_span_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('exact','partial','reordered','composite','ambiguous','missing','unresolved')),
  gap_reason TEXT,
  basis_json TEXT NOT NULL CHECK (json_valid(basis_json) AND json_type(basis_json) = 'object'),
  part_start INTEGER CHECK (part_start IS NULL OR part_start BETWEEN 0 AND 9007199254740991),
  part_end INTEGER CHECK (part_end IS NULL OR part_end BETWEEN 1 AND 9007199254740991),
  text_content_id TEXT REFERENCES text_payloads(content_id),
  text_ranges_json TEXT CHECK (text_ranges_json IS NULL OR
    (json_valid(text_ranges_json) AND json_type(text_ranges_json) = 'array' AND json_array_length(text_ranges_json) > 0)),
  notes_state TEXT CHECK (notes_state IS NULL OR notes_state IN ('present','empty','unavailable')),
  notes_output_id TEXT REFERENCES prepared_outputs(id),
  units_json TEXT NOT NULL CHECK (json_valid(units_json) AND json_type(units_json) = 'array'),
  CHECK (role <> 'superscription' OR reader_ref GLOB '*.1'),
  CHECK ((part_start IS NULL) = (part_end IS NULL) AND (part_start IS NULL OR part_start < part_end)),
  -- A gap has a reason and no native fields; any other row has the verse, its text and notes state.
  CHECK ((status IN ('ambiguous','missing','unresolved') AND gap_reason IS NOT NULL AND length(gap_reason) > 0
          AND native_ref IS NULL AND span_id IS NULL AND mapped_span_id IS NULL AND part_start IS NULL
          AND text_content_id IS NULL AND text_ranges_json IS NULL AND notes_state IS NULL AND notes_output_id IS NULL) OR
         (status IN ('exact','partial','reordered','composite') AND gap_reason IS NULL
          AND native_ref IS NOT NULL AND span_id IS NOT NULL AND mapped_span_id IS NOT NULL AND notes_state IS NOT NULL
          AND (text_content_id IS NULL) <> (text_ranges_json IS NULL))),
  CHECK ((notes_state = 'present') = (notes_output_id IS NOT NULL)),
  -- A part-verse row names the mapped part's own span; a whole-verse row may name the verse or
  -- a span of its own (an explicit mapping such as a renumbering).
  CHECK (part_start IS NULL OR mapped_span_id IS NOT span_id),
  FOREIGN KEY(span_id, source_revision_id) REFERENCES native_spans(id, source_revision_id),
  FOREIGN KEY(mapped_span_id, source_revision_id) REFERENCES native_spans(id, source_revision_id),
  PRIMARY KEY(output_id, reader_order, role, ordinal)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER passage_lookup_insert_guard BEFORE INSERT ON passage_lookup
WHEN NOT EXISTS (
    SELECT 1 FROM prepared_outputs p WHERE p.id = NEW.output_id AND p.kind = 'passage_lookup'
      AND json_extract(p.native_extent_json, '$.source_revision_id') = NEW.source_revision_id
      AND NEW.reader_order BETWEEN json_extract(p.native_extent_json, '$.reader_order_range[0]')
                               AND json_extract(p.native_extent_json, '$.reader_order_range[1]'))
  OR (SELECT kind FROM source_nodes WHERE id = NEW.source_revision_id) IS NOT 'source_revision'
  OR EXISTS (SELECT 1 FROM release_outputs WHERE output_id = NEW.output_id)
  OR (NEW.role = 'superscription' AND NEW.mapped_span_id IS NOT NULL AND
      (SELECT kind FROM native_spans WHERE id = NEW.mapped_span_id) IS NOT 'superscription')
  -- The text location is the verse span's own, and every R2 range is complete with a positive length.
  OR (NEW.span_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM native_spans s WHERE s.id = NEW.span_id AND s.content_id IS NEW.text_content_id
      AND (s.body_ranges_json = NEW.text_ranges_json OR (NEW.text_ranges_json IS NULL AND json_array_length(s.body_ranges_json) = 0))))
  OR EXISTS (
    SELECT 1 FROM json_each(NEW.text_ranges_json) r
    WHERE json_type(r.value, '$.segment_ordinal') IS NOT 'integer' OR json_type(r.value, '$.artifact_id') IS NOT 'text'
      OR json_type(r.value, '$.byte_offset') IS NOT 'integer' OR json_type(r.value, '$.byte_length') IS NOT 'integer'
      OR json_extract(r.value, '$.byte_length') < 1 OR length(json_extract(r.value, '$.sha256')) IS NOT 64)
BEGIN SELECT RAISE(ABORT, 'Invalid passage lookup row or output already belongs to a release'); END;

CREATE TRIGGER passage_lookup_immutable BEFORE UPDATE ON passage_lookup
BEGIN SELECT RAISE(ABORT, 'Prepared passage lookup rows are immutable'); END;

CREATE TRIGGER passage_lookup_delete_selected BEFORE DELETE ON passage_lookup
WHEN EXISTS (
  SELECT 1 FROM release_outputs ro JOIN release_selection rs
  ON ro.release_id IN (rs.current_release_id, rs.previous_release_id) WHERE ro.output_id = OLD.output_id)
BEGIN SELECT RAISE(ABORT, 'Selected passage lookup rows are immutable'); END;

CREATE TRIGGER release_passage_lookup_scheme_guard BEFORE INSERT ON release_outputs
WHEN EXISTS (
  SELECT 1 FROM passage_lookup l JOIN releases r ON r.id = NEW.release_id
  WHERE l.output_id = NEW.output_id
    AND json_extract(r.schema_versions_json, '$.reader_scheme_version') IS NOT l.reader_scheme_version
  LIMIT 1)
BEGIN SELECT RAISE(ABORT, 'Passage lookup output requires the matching release catalogue version'); END;

-- The release's stored summary (migration 0015) also lists its lookup outputs, one row per
-- source with capability 'passage_lookup', each output with its reader-order range, so Study
-- finds the output for a verse with one read.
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
  WHERE ro.release_id IN (NEW.current_release_id, NEW.previous_release_id)
  GROUP BY ro.release_id, json_extract(p.native_extent_json, '$.source_revision_id');
END;
