-- Isolated target only: continue 0025. No legacy rows are migrated.
-- Extent order is source-native, independent of the reader catalogue or scope ID.
ALTER TABLE scope_generation ADD COLUMN extent_order INTEGER NOT NULL DEFAULT 0
  CHECK (extent_order >= 0);

CREATE INDEX book_route_scope ON book_route(scope_id, generation);
CREATE INDEX passage_reference_order ON passage(
  scope_id, generation, scheme, role, reference_ordinal);
CREATE INDEX passage_unit_members ON passage(scope_id, generation, unit_key, role, piece)
  WHERE unit_key <> '';
CREATE INDEX passage_object ON passage(object_id) WHERE object_id IS NOT NULL;
CREATE INDEX literary_unit_object ON literary_unit(object_id) WHERE object_id IS NOT NULL;
CREATE INDEX exact_key_object ON exact_key(object_id) WHERE object_id IS NOT NULL;
CREATE INDEX scope_statement_object ON scope_statement(object_id) WHERE object_id IS NOT NULL;
CREATE INDEX object_retirement ON object(scope_id, retire_after) WHERE state = 'available';

-- direct-positions/1: five unsigned 32-bit integers per occurrence.
-- The ceiling is a format safety bound, not a measured operational page size.
CREATE TRIGGER exact_key_positions_insert BEFORE INSERT ON exact_key
WHEN NEW.kind = 'positions' AND (
  NEW.hit_count > 4096 OR length(NEW.positions) <> NEW.hit_count * 20)
BEGIN SELECT RAISE(ABORT, 'Invalid direct position page'); END;

CREATE TRIGGER exact_key_positions_update BEFORE UPDATE ON exact_key
WHEN NEW.kind = 'positions' AND (
  NEW.hit_count > 4096 OR length(NEW.positions) <> NEW.hit_count * 20)
BEGIN SELECT RAISE(ABORT, 'Invalid direct position page'); END;

-- Coverage explicitly declares the exact component set; page writes cannot
-- introduce an undeclared component, and a coverage change cannot hide one.
-- This is a write-side guard, not a scan on the Study read path.
CREATE VIEW exact_namespace_component AS
SELECT g.scope_id, g.generation,
  json_extract(n.value, '$.family') AS family,
  json_extract(n.value, '$.language') AS language,
  json_extract(n.value, '$.method_version') AS method_version,
  json_extract(n.value, '$.qualifier_kind') AS qualifier_kind,
  json_extract(n.value, '$.qualifier_id') AS qualifier_id,
  c.value AS component_id
FROM scope_generation g
CROSS JOIN json_each(g.coverage_json, '$.exact_keys') n
CROSS JOIN json_each(n.value, '$.component_ids') c
WHERE json_type(n.value, '$.component_ids') = 'array' AND c.type = 'text';

CREATE TRIGGER exact_key_namespace_insert BEFORE INSERT ON exact_key
WHEN NOT EXISTS (
  SELECT 1 FROM exact_namespace_component n
  WHERE n.scope_id = NEW.scope_id AND n.generation = NEW.generation
    AND n.family = NEW.family AND n.language = NEW.language
    AND n.method_version = NEW.method_version AND n.qualifier_kind = NEW.qualifier_kind
    AND n.qualifier_id = NEW.qualifier_id AND n.component_id = NEW.component_id)
BEGIN SELECT RAISE(ABORT, 'Exact key component is not declared by namespace'); END;

CREATE TRIGGER exact_key_namespace_update BEFORE UPDATE ON exact_key
WHEN NOT EXISTS (
  SELECT 1 FROM exact_namespace_component n
  WHERE n.scope_id = NEW.scope_id AND n.generation = NEW.generation
    AND n.family = NEW.family AND n.language = NEW.language
    AND n.method_version = NEW.method_version AND n.qualifier_kind = NEW.qualifier_kind
    AND n.qualifier_id = NEW.qualifier_id AND n.component_id = NEW.component_id)
BEGIN SELECT RAISE(ABORT, 'Exact key component is not declared by namespace'); END;

CREATE TRIGGER exact_key_namespace_coverage AFTER UPDATE OF coverage_json ON scope_generation
WHEN EXISTS (
  SELECT 1 FROM exact_key k
  WHERE k.scope_id = NEW.scope_id AND k.generation = NEW.generation
    AND NOT EXISTS (
      SELECT 1 FROM exact_namespace_component n
      WHERE n.scope_id = k.scope_id AND n.generation = k.generation
        AND n.family = k.family AND n.language = k.language
        AND n.method_version = k.method_version AND n.qualifier_kind = k.qualifier_kind
        AND n.qualifier_id = k.qualifier_id AND n.component_id = k.component_id))
BEGIN SELECT RAISE(ABORT, 'Coverage omits an existing exact key component'); END;

-- A literary span is source-independent. Its checked serving projection is one
-- ordered record per contiguous shard range (or explicit gap), not per verse.
-- Multiple target bases may be staged; only the current compatible pair serves.
CREATE TABLE unit_text_range (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  unit_key TEXT NOT NULL,
  span_piece INTEGER NOT NULL CHECK (span_piece >= 0),
  span_dependency_id TEXT NOT NULL CHECK (length(span_dependency_id) = 64 AND span_dependency_id NOT GLOB '*[^0-9a-f]*'),
  target_scope_id TEXT NOT NULL,
  target_generation INTEGER NOT NULL,
  target_basis_digest TEXT NOT NULL CHECK (length(target_basis_digest) = 64 AND target_basis_digest NOT GLOB '*[^0-9a-f]*'),
  component_id TEXT NOT NULL REFERENCES source_component(id),
  range_piece INTEGER NOT NULL CHECK (range_piece >= 0),
  range_count INTEGER NOT NULL CHECK (range_count > range_piece),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  mapping_state TEXT NOT NULL CHECK (mapping_state IN ('exact', 'partial', 'reordered', 'composite', 'disputed', 'ambiguous', 'missing', 'unresolved')),
  mapping_basis TEXT NOT NULL,
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'partial', 'known_empty', 'missing', 'unresolved')),
  gap_reason TEXT,
  object_id TEXT REFERENCES object(id),
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(scope_id, generation, unit_key, span_piece, span_dependency_id, target_scope_id,
    target_generation, target_basis_digest, range_piece),
  FOREIGN KEY(scope_id, generation, unit_key) REFERENCES literary_unit(scope_id, generation, unit_key),
  FOREIGN KEY(target_scope_id, target_generation) REFERENCES scope_generation(scope_id, generation),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
    AND (object_id IS NULL) = (byte_length IS NULL)
    AND (object_id IS NULL) = (sha256 IS NULL)),
  CHECK ((coverage_state IN ('available', 'partial')) = (object_id IS NOT NULL)),
  CHECK (object_id IS NULL OR native_ref_json IS NOT NULL),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved')
    OR length(gap_reason) > 0 AND gap_reason IS NOT NULL)
) STRICT, WITHOUT ROWID;

CREATE INDEX unit_text_range_object ON unit_text_range(object_id) WHERE object_id IS NOT NULL;
CREATE INDEX unit_text_range_target ON unit_text_range(target_scope_id, target_generation, target_basis_digest);

-- Validate both the assertion span identity and the cross-scope object attachment.
CREATE TRIGGER unit_text_range_insert BEFORE INSERT ON unit_text_range
WHEN NOT EXISTS (
  SELECT 1 FROM passage p INDEXED BY scope_unit_span
  JOIN literary_unit u ON u.scope_id = p.scope_id AND u.generation = p.generation
    AND u.unit_key = p.unit_key AND u.component_id = p.component_id
  JOIN scope_generation g ON g.scope_id = NEW.target_scope_id AND g.generation = NEW.target_generation
  JOIN scope s ON s.id = g.scope_id
  JOIN source_component c ON c.id = NEW.component_id AND c.source_id = s.source_id
  LEFT JOIN object o ON o.id = NEW.object_id
  WHERE p.scope_id = NEW.scope_id AND p.generation = NEW.generation
    AND p.unit_key = NEW.unit_key AND p.role = 'unit_span' AND p.piece = NEW.span_piece
    AND p.dependency_id = NEW.span_dependency_id AND g.basis_digest = NEW.target_basis_digest
    AND (p.target_source_id IS NULL OR p.target_source_id = s.source_id)
    AND EXISTS (SELECT 1 FROM book_route b WHERE b.scope_id = s.id
      AND b.generation = g.generation AND b.scheme = p.target_scheme
      AND b.book_alias = p.target_book)
    AND (NEW.native_ref_json IS NULL OR
      json_extract(NEW.native_ref_json, '$.source_revision_id') = c.source_revision_id)
    AND (NEW.object_id IS NULL OR (o.scope_id = s.id AND o.component_id = c.id
      AND o.state = 'available' AND NEW.byte_start <= o.byte_count - NEW.byte_length)))
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched unit text range'); END;

-- A complete row list is not a publication receipt. At least one of the
-- two scope generations must be staged; existing checked selection is the
-- only operation that exposes a newly prepared pair.
CREATE TRIGGER unit_text_range_stage BEFORE INSERT ON unit_text_range
WHEN EXISTS (
  SELECT 1 FROM scope u CROSS JOIN scope t
  WHERE u.id = NEW.scope_id AND u.active_generation = NEW.generation
    AND t.id = NEW.target_scope_id AND t.active_generation = NEW.target_generation)
BEGIN SELECT RAISE(ABORT, 'Stage unit text range under an inactive scope'); END;

-- Replacement by a new verified basis, not in-place mutation of a locator.
CREATE TRIGGER unit_text_range_immutable BEFORE UPDATE ON unit_text_range
BEGIN SELECT RAISE(ABORT, 'Replace unit text range under its checked basis'); END;

-- All projected ranges, including staged ones, participate in reference
-- protection. The assertion component is the owning scope's component;
-- the separate attachment guard checks the attributed text component.
DROP VIEW scope_reference;
-- D1 limits each compound SELECT to five terms; group the final two.
CREATE VIEW scope_reference AS
SELECT scope_id, generation, component_id, object_id FROM passage
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM literary_unit
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM exact_key
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM scope_statement
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM (
  SELECT scope_id, generation, component_id, NULL AS object_id FROM scope_package
  UNION ALL
  SELECT r.scope_id, r.generation, u.component_id, r.object_id
  FROM unit_text_range r JOIN literary_unit u ON u.scope_id = r.scope_id
    AND u.generation = r.generation AND u.unit_key = r.unit_key
);

-- Find overlapping/contained independently attributed units without walking
-- verse links. The target scheme/book and ordinal interval are the search keys.
CREATE INDEX unit_span_overlap ON passage(scope_id, generation, target_scheme,
  target_book, target_start_ordinal, target_end_ordinal)
  WHERE role = 'unit_span';
