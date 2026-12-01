-- A passage lookup gap may carry the notes of a native verse that has alternate wording only
-- (P13): a reader verse without base-text wording that a second text prints (for example
-- Susanna 1:1, printed only in the Theodotion text). The gap keeps its status, reason and
-- missing text; it also names that native verse (native_ref, span_id) and its notes
-- (notes_state 'present', notes_output_id), so a passage read delivers them with the gap.
-- Only the gap CHECK changes: the table is rebuilt with it, and its rows, index and guards
-- are kept as they were.
DROP TRIGGER release_passage_lookup_scheme_guard;
DROP TRIGGER passage_lookup_insert_guard;
DROP TRIGGER passage_lookup_immutable;
DROP TRIGGER passage_lookup_delete_selected;
DROP INDEX passage_lookup_order;
ALTER TABLE passage_lookup RENAME TO passage_lookup_old;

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
  -- A gap has a reason, no mapped span, no wording and no part. It names no native verse, or the
  -- verse whose notes it carries (its notes are then present); any other row has the verse, its
  -- text and notes state.
  CHECK ((status IN ('ambiguous','missing','unresolved') AND gap_reason IS NOT NULL AND length(gap_reason) > 0
          AND mapped_span_id IS NULL AND part_start IS NULL
          AND text_content_id IS NULL AND text_ranges_json IS NULL
          AND ((native_ref IS NULL AND span_id IS NULL AND notes_state IS NULL AND notes_output_id IS NULL)
            OR (native_ref IS NOT NULL AND span_id IS NOT NULL AND notes_state IS 'present'))) OR
         (status IN ('exact','partial','reordered','composite') AND gap_reason IS NULL
          AND native_ref IS NOT NULL AND span_id IS NOT NULL AND mapped_span_id IS NOT NULL AND notes_state IS NOT NULL
          AND (text_content_id IS NULL) <> (text_ranges_json IS NULL))),
  CHECK ((notes_state = 'present') = (notes_output_id IS NOT NULL)),
  CHECK (part_start IS NULL OR mapped_span_id IS NOT span_id),
  FOREIGN KEY(span_id, source_revision_id) REFERENCES native_spans(id, source_revision_id),
  FOREIGN KEY(mapped_span_id, source_revision_id) REFERENCES native_spans(id, source_revision_id),
  PRIMARY KEY(output_id, reader_order, role, ordinal)
) STRICT, WITHOUT ROWID;

INSERT INTO passage_lookup SELECT * FROM passage_lookup_old;
DROP TABLE passage_lookup_old;
CREATE INDEX passage_lookup_order ON passage_lookup(reader_order, source_revision_id);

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
