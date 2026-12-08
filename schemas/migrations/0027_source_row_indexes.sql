-- Simplify the isolated, not-yet-loaded target's exact-key schema.
-- Keep earlier applied migrations immutable; never discard prepared index data.
CREATE TABLE exact_key_migration_guard (empty INTEGER NOT NULL CHECK (empty = 1)) STRICT;
INSERT INTO exact_key_migration_guard
SELECT NOT EXISTS (SELECT 1 FROM exact_key)
  AND NOT EXISTS (
    SELECT 1 FROM scope_generation g
    CROSS JOIN json_each(g.coverage_json, '$.exact_keys') n
  );
DROP TABLE exact_key_migration_guard;

DROP TRIGGER exact_key_namespace_coverage;
DROP VIEW exact_namespace_component;
DROP TABLE exact_key;

CREATE TABLE exact_key (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES source_component(id),
  family TEXT NOT NULL,
  language TEXT NOT NULL,
  key TEXT NOT NULL,
  method_version TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('positions', 'entry', 'gap')),
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'partial', 'known_empty', 'missing', 'unresolved')),
  gap_reason TEXT,
  positions BLOB,
  hit_count INTEGER CHECK (hit_count > 0),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  object_id TEXT REFERENCES object(id),
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(scope_id, generation, family, language, key,
    method_version, ordinal),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (sha256 IS NULL)),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL),
  CHECK ((kind = 'positions') = (positions IS NOT NULL)
     AND (kind = 'positions') = (hit_count IS NOT NULL)),
  CHECK ((kind = 'entry') = (native_ref_json IS NOT NULL)
     AND (kind = 'entry') = (object_id IS NOT NULL)),
  CHECK ((kind <> 'gap') = (coverage_state IN ('available', 'partial')))
) STRICT, WITHOUT ROWID;

CREATE INDEX exact_key_object ON exact_key(object_id) WHERE object_id IS NOT NULL;

CREATE TRIGGER exact_key_object_insert BEFORE INSERT ON exact_key
WHEN NOT EXISTS (
  SELECT 1 FROM source_component c JOIN scope s ON s.source_id = c.source_id
  LEFT JOIN object o ON o.id = NEW.object_id
  WHERE c.id = NEW.component_id AND s.id = NEW.scope_id
    AND (NEW.native_ref_json IS NULL OR
      json_extract(NEW.native_ref_json, '$.source_revision_id') = c.source_revision_id)
    AND (NEW.object_id IS NULL OR (o.scope_id = NEW.scope_id
      AND o.component_id = c.id AND o.state = 'available'
      AND NEW.byte_start <= o.byte_count - NEW.byte_length)))
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched object range'); END;

CREATE TRIGGER exact_key_object_update BEFORE UPDATE ON exact_key
WHEN NOT EXISTS (
  SELECT 1 FROM source_component c JOIN scope s ON s.source_id = c.source_id
  LEFT JOIN object o ON o.id = NEW.object_id
  WHERE c.id = NEW.component_id AND s.id = NEW.scope_id
    AND (NEW.native_ref_json IS NULL OR
      json_extract(NEW.native_ref_json, '$.source_revision_id') = c.source_revision_id)
    AND (NEW.object_id IS NULL OR (o.scope_id = NEW.scope_id
      AND o.component_id = c.id AND o.state = 'available'
      AND NEW.byte_start <= o.byte_count - NEW.byte_length)))
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched object range'); END;

CREATE TRIGGER exact_key_dependency_update BEFORE UPDATE ON exact_key
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scope_id IS NOT OLD.scope_id
  OR NEW.component_id IS NOT OLD.component_id
  OR NEW.family IS NOT OLD.family
  OR NEW.language IS NOT OLD.language
  OR NEW.key IS NOT OLD.key
  OR NEW.method_version IS NOT OLD.method_version
  OR NEW.ordinal IS NOT OLD.ordinal
  OR NEW.kind IS NOT OLD.kind
  OR NEW.coverage_state IS NOT OLD.coverage_state
  OR NEW.gap_reason IS NOT OLD.gap_reason
  OR NEW.positions IS NOT OLD.positions
  OR NEW.hit_count IS NOT OLD.hit_count
  OR NEW.native_ref_json IS NOT OLD.native_ref_json
  OR NEW.object_id IS NOT OLD.object_id
  OR NEW.byte_start IS NOT OLD.byte_start
  OR NEW.byte_length IS NOT OLD.byte_length
  OR NEW.sha256 IS NOT OLD.sha256)
BEGIN SELECT RAISE(ABORT, 'Changed record requires a new dependency identity'); END;

CREATE VIEW exact_namespace_component AS
SELECT g.scope_id, g.generation,
  json_extract(n.value, '$.family') AS family,
  json_extract(n.value, '$.language') AS language,
  json_extract(n.value, '$.method_version') AS method_version,
  c.value AS component_id
FROM scope_generation g
CROSS JOIN json_each(g.coverage_json, '$.exact_keys') n
CROSS JOIN json_each(n.value, '$.component_ids') c
WHERE json_type(n.value, '$.component_ids') = 'array' AND c.type = 'text';

CREATE TRIGGER exact_key_positions_insert BEFORE INSERT ON exact_key
WHEN NEW.kind = 'positions' AND (
  NEW.hit_count > 4096 OR length(NEW.positions) <> NEW.hit_count * 20)
BEGIN SELECT RAISE(ABORT, 'Invalid direct position page'); END;

CREATE TRIGGER exact_key_positions_update BEFORE UPDATE ON exact_key
WHEN NEW.kind = 'positions' AND (
  NEW.hit_count > 4096 OR length(NEW.positions) <> NEW.hit_count * 20)
BEGIN SELECT RAISE(ABORT, 'Invalid direct position page'); END;

CREATE TRIGGER exact_key_namespace_insert BEFORE INSERT ON exact_key
WHEN NOT EXISTS (
  SELECT 1 FROM exact_namespace_component n
  WHERE n.scope_id = NEW.scope_id AND n.generation = NEW.generation
    AND n.family = NEW.family AND n.language = NEW.language
    AND n.method_version = NEW.method_version
    AND n.component_id = NEW.component_id)
BEGIN SELECT RAISE(ABORT, 'Exact key component is not declared by namespace'); END;

CREATE TRIGGER exact_key_namespace_update BEFORE UPDATE ON exact_key
WHEN NOT EXISTS (
  SELECT 1 FROM exact_namespace_component n
  WHERE n.scope_id = NEW.scope_id AND n.generation = NEW.generation
    AND n.family = NEW.family AND n.language = NEW.language
    AND n.method_version = NEW.method_version
    AND n.component_id = NEW.component_id)
BEGIN SELECT RAISE(ABORT, 'Exact key component is not declared by namespace'); END;

CREATE TRIGGER exact_key_namespace_coverage AFTER UPDATE OF coverage_json ON scope_generation
WHEN EXISTS (
  SELECT 1 FROM exact_key k
  WHERE k.scope_id = NEW.scope_id AND k.generation = NEW.generation
    AND NOT EXISTS (
      SELECT 1 FROM exact_namespace_component n
      WHERE n.scope_id = k.scope_id AND n.generation = k.generation
        AND n.family = k.family AND n.language = k.language
        AND n.method_version = k.method_version
        AND n.component_id = k.component_id))
BEGIN SELECT RAISE(ABORT, 'Coverage omits an existing exact key component'); END;

-- Shared aid objects contain multiple admitted source components. All
-- declared dependencies must remain eligible, including direct object reopening.
DROP VIEW active_exact_key;
CREATE VIEW active_exact_key AS
SELECT r.* FROM exact_key r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
WHERE (r.object_id IS NULL OR o.id IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM exact_namespace_component n
    WHERE n.scope_id = r.scope_id AND n.generation = r.generation
      AND n.family = r.family AND n.language = r.language
      AND n.method_version = r.method_version
      AND NOT EXISTS (SELECT 1 FROM eligible_component d WHERE d.id = n.component_id));

-- Expose the exact attributed contributors of shared eligible rows as well as their anchor.
DROP VIEW active_component;
CREATE VIEW active_component AS
SELECT c.id, c.source_id, c.source_revision_id, c.component, c.origin,
  c.attribution_json, c.terms_basis, c.notices_json, c.restrictions_json,
  c.public_redistribution
FROM eligible_component c WHERE (
  EXISTS (SELECT 1 FROM active_scope g WHERE g.component_id = c.id)
  OR EXISTS (SELECT 1 FROM active_passage r WHERE r.component_id = c.id)
  OR EXISTS (SELECT 1 FROM active_literary_unit r WHERE r.component_id = c.id)
  OR EXISTS (SELECT 1 FROM active_exact_key r WHERE r.component_id = c.id)
  OR EXISTS (SELECT 1 FROM active_scope_statement r WHERE r.component_id = c.id)
  OR EXISTS (SELECT 1 FROM active_scope_package r WHERE r.component_id = c.id)
  OR EXISTS (
    SELECT 1 FROM exact_namespace_component n JOIN active_scope g
      ON n.scope_id = g.scope_id AND n.generation = g.generation
    WHERE n.component_id = c.id AND NOT EXISTS (
      SELECT 1 FROM exact_namespace_component d
      WHERE d.scope_id = n.scope_id AND d.generation = n.generation
        AND d.family = n.family AND d.language = n.language
        AND d.method_version = n.method_version
        AND NOT EXISTS (SELECT 1 FROM eligible_component e WHERE e.id = d.component_id))));
