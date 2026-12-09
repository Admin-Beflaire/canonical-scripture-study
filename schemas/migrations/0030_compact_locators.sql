-- Compact target, following 0029. Never apply this to loaded serving data.
-- Control/source history and original registrations remain; only derived serving
-- records are replaced. The authorized reset/preservation and compatible readers
-- and writers are prerequisites to deployment, not operations in this migration.
CREATE TABLE compact_migration_guard (empty INTEGER NOT NULL CHECK (empty = 1)) STRICT;
INSERT INTO compact_migration_guard
SELECT NOT EXISTS (SELECT 1 FROM scope WHERE active_generation IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM passage)
  AND NOT EXISTS (SELECT 1 FROM literary_unit)
  AND NOT EXISTS (SELECT 1 FROM unit_text_range)
  AND NOT EXISTS (SELECT 1 FROM exact_key)
  AND NOT EXISTS (SELECT 1 FROM book_route)
  AND NOT EXISTS (SELECT 1 FROM package_entry)
  AND NOT EXISTS (SELECT 1 FROM scope_package)
  AND NOT EXISTS (SELECT 1 FROM scope_statement)
  AND NOT EXISTS (SELECT 1 FROM object WHERE state <> 'retired')
  AND NOT EXISTS (SELECT 1 FROM control_job WHERE state IN ('intended','dispatched','running'))
  AND NOT EXISTS (SELECT 1 FROM control_attempt WHERE settled = 0);
DROP TABLE compact_migration_guard;

DROP TRIGGER scope_publish;
DROP TRIGGER object_protect_active;
DROP TRIGGER exact_key_namespace_coverage;
DROP VIEW publishable_scope_generation;
DROP VIEW scope_reference;
DROP VIEW active_package_entry;
DROP VIEW active_dependency;
DROP VIEW active_object;
DROP VIEW active_component;
DROP VIEW active_passage;
DROP VIEW active_literary_unit;
DROP VIEW active_exact_key;
DROP VIEW active_scope_statement;
DROP VIEW active_scope_package;
DROP VIEW active_book_route;
DROP VIEW active_source;
DROP VIEW active_scope;
DROP VIEW eligible_scope_generation;
DROP VIEW exact_namespace_component;

DROP TABLE unit_text_range;
DROP TABLE passage;
DROP TABLE literary_unit;
DROP TABLE exact_key;
DROP TABLE package_entry;
DROP TABLE scope_package;
DROP TABLE scope_statement;
DROP TABLE book_route;

-- A compact generation key replaces repeated text scope IDs and generation
-- pairs in the high-volume indexes. Prior generations remain historical,
-- without a compact key, and cannot be selected by the new format.
ALTER TABLE scope_generation ADD COLUMN index_id INTEGER CHECK (index_id > 0);
CREATE UNIQUE INDEX scope_generation_index_id ON scope_generation(index_id);
CREATE TRIGGER scope_generation_index_assign AFTER INSERT ON scope_generation
WHEN NEW.index_id IS NULL
BEGIN
  UPDATE scope_generation SET index_id = (SELECT COALESCE(MAX(index_id), 0) + 1 FROM scope_generation)
  WHERE scope_id = NEW.scope_id AND generation = NEW.generation;
END;
CREATE TRIGGER scope_generation_index_immutable BEFORE UPDATE OF index_id ON scope_generation
WHEN OLD.index_id IS NOT NULL AND NEW.index_id IS NOT OLD.index_id
BEGIN SELECT RAISE(ABORT, 'Generation index identity is immutable'); END;

-- Preserve retired key tombstones. Byte proof and input/method lineage belong
-- in the retained checked manifest, not in the serving registry or locators.
ALTER TABLE object RENAME TO previous_object;
CREATE TABLE object (
  index_id INTEGER PRIMARY KEY CHECK (index_id > 0),
  id TEXT NOT NULL UNIQUE,
  scope_id TEXT NOT NULL REFERENCES scope(id),
  component_id TEXT NOT NULL REFERENCES source_component(id),
  object_key TEXT NOT NULL UNIQUE CHECK (length(object_key) > 0),
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  state TEXT NOT NULL DEFAULT 'available' CHECK (state IN ('available','deleting','retired')),
  retire_after INTEGER CHECK (retire_after >= 0)
) STRICT;
INSERT INTO object(id,scope_id,component_id,object_key,byte_count,state,retire_after)
SELECT id,scope_id,component_id,object_key,byte_count,state,retire_after FROM previous_object;
DROP TABLE previous_object;
CREATE INDEX object_retirement ON object(scope_id,retire_after) WHERE state = 'available';
CREATE TRIGGER object_identity BEFORE UPDATE OF index_id,id,scope_id,component_id,object_key,byte_count ON object
BEGIN SELECT RAISE(ABORT, 'Object identity is immutable'); END;
CREATE TRIGGER object_no_reissue BEFORE INSERT ON object
WHEN EXISTS (SELECT 1 FROM object WHERE id = NEW.id OR object_key = NEW.object_key OR index_id = NEW.index_id)
BEGIN SELECT RAISE(ABORT, 'Object identity already registered'); END;
CREATE TRIGGER object_keep_identity BEFORE DELETE ON object
BEGIN SELECT RAISE(ABORT, 'Retain object identity'); END;
CREATE TRIGGER object_lifecycle BEFORE UPDATE OF state ON object
WHEN NEW.state <> OLD.state AND NOT (
  (OLD.state = 'available' AND NEW.state = 'deleting')
  OR (OLD.state = 'deleting' AND NEW.state = 'retired'))
BEGIN SELECT RAISE(ABORT, 'Invalid object lifecycle'); END;

CREATE TABLE book_route (
  scheme TEXT NOT NULL,
  book_alias TEXT NOT NULL,
  generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available','partial','known_empty','missing','unresolved')),
  gap_reason TEXT,
  PRIMARY KEY(scheme,book_alias,generation_id),
  CHECK (coverage_state NOT IN ('partial','missing','unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL)
) STRICT, WITHOUT ROWID;
CREATE INDEX book_route_generation ON book_route(generation_id);

-- A unit belongs to the independently prepared structural scope and resolves
-- one contiguous block in a target text generation. Subunits are metadata,
-- not additional copies of text. The next block may address another extent.
CREATE TABLE literary_unit (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  target_generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  unit_key TEXT NOT NULL,
  reader_start INTEGER CHECK (reader_start >= 0),
  reader_end INTEGER CHECK (reader_end >= reader_start),
  native_start ANY NOT NULL,
  native_end ANY NOT NULL,
  subunits_json TEXT NOT NULL CHECK (json_valid(subunits_json) AND json_type(subunits_json) = 'array'),
  next_unit_id INTEGER REFERENCES literary_unit(id),
  UNIQUE(generation_id,target_generation_id,unit_key),
  CHECK ((reader_start IS NULL) = (reader_end IS NULL)),
  CHECK (next_unit_id IS NULL OR next_unit_id <> id)
) STRICT;
CREATE INDEX literary_unit_target ON literary_unit(target_generation_id);
CREATE TABLE unit_range (
  unit_id INTEGER NOT NULL REFERENCES literary_unit(id),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  shard_id INTEGER NOT NULL REFERENCES object(index_id),
  byte_offset INTEGER NOT NULL CHECK (byte_offset >= 0),
  byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  PRIMARY KEY(unit_id,ordinal)
) STRICT, WITHOUT ROWID;
CREATE INDEX unit_range_shard ON unit_range(shard_id);

-- One ordinary source-native range, one locator for both reference routes.
-- The native coordinate codec is source-specific; use a numeric reference
-- where the scheme permits, otherwise retain the exact native label.
CREATE TABLE passage (
  generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  nrsva INTEGER CHECK (nrsva >= 0),
  native_ref ANY NOT NULL CHECK (
    (typeof(native_ref) = 'integer' AND native_ref >= 0)
    OR (typeof(native_ref) = 'text' AND length(native_ref) > 0)),
  shard_id INTEGER NOT NULL REFERENCES object(index_id),
  byte_offset INTEGER NOT NULL CHECK (byte_offset >= 0),
  byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  unit_id INTEGER REFERENCES literary_unit(id),
  PRIMARY KEY(generation_id,native_ref)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX passage_reader ON passage(generation_id,nrsva) WHERE nrsva IS NOT NULL;
CREATE INDEX passage_shard ON passage(shard_id);
CREATE INDEX passage_unit ON passage(unit_id) WHERE unit_id IS NOT NULL;

-- Only actual exceptions: composite/reordered or part-verse correspondences,
-- superscriptions, or a checked unavailable/unresolved reader anchor.
-- Scalar part bounds address the containing native text, not its UTF-8 bytes.
CREATE TABLE passage_mapping (
  generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  nrsva INTEGER NOT NULL CHECK (nrsva >= 0),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  native_ref ANY,
  role TEXT NOT NULL CHECK (role IN ('numbered_text','superscription')),
  status TEXT NOT NULL CHECK (status IN ('exact','partial','reordered','composite','disputed','ambiguous','missing','unresolved')),
  part_start INTEGER CHECK (part_start >= 0),
  part_end INTEGER CHECK (part_end > part_start),
  basis TEXT NOT NULL,
  gap_reason TEXT,
  PRIMARY KEY(generation_id,nrsva,ordinal),
  FOREIGN KEY(generation_id,native_ref) REFERENCES passage(generation_id,native_ref),
  CHECK ((part_start IS NULL) = (part_end IS NULL)),
  CHECK ((native_ref IS NULL) = (status IN ('ambiguous','missing','unresolved'))),
  CHECK (native_ref IS NOT NULL OR (part_start IS NULL AND length(gap_reason) > 0 AND gap_reason IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX passage_mapping_native ON passage_mapping(generation_id,native_ref) WHERE native_ref IS NOT NULL;

-- Relationship assertions remain separate from passage/structural locators.
-- Detailed source evidence, basis and uncertainty live in the asserted R2 range.
CREATE TABLE relationship (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  native_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  direction TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('exact','partial','reordered','composite','disputed','ambiguous','missing','unresolved')),
  shard_id INTEGER NOT NULL REFERENCES object(index_id),
  byte_offset INTEGER NOT NULL CHECK (byte_offset >= 0),
  byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  UNIQUE(generation_id,native_key)
) STRICT;
CREATE INDEX relationship_shard ON relationship(shard_id);
CREATE TABLE relationship_member (
  relationship_id INTEGER NOT NULL REFERENCES relationship(id),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  scheme TEXT NOT NULL,
  book TEXT NOT NULL,
  source_id TEXT REFERENCES source(id),
  first INTEGER CHECK (first >= 0),
  last INTEGER CHECK (last >= first),
  role TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('exact','partial','reordered','composite','disputed','ambiguous','missing','unresolved')),
  PRIMARY KEY(relationship_id,ordinal),
  CHECK ((first IS NULL) = (last IS NULL)),
  CHECK (first IS NOT NULL OR status IN ('ambiguous','missing','unresolved'))
) STRICT, WITHOUT ROWID;
CREATE INDEX relationship_member_seek ON relationship_member(scheme,book,first,last)
  WHERE first IS NOT NULL;

-- Share the search/aid namespace and its checked contributor/coverage basis
-- once. Source-qualified key semantics remain distinct; no per-key metadata.
CREATE TABLE index_namespace (
  id INTEGER PRIMARY KEY CHECK (id > 0),
  generation_id INTEGER NOT NULL REFERENCES scope_generation(index_id),
  kind TEXT NOT NULL CHECK (kind IN ('aid','positions')),
  family TEXT NOT NULL,
  language TEXT NOT NULL,
  method_version TEXT NOT NULL,
  qualifier TEXT NOT NULL DEFAULT '',
  coverage_json TEXT NOT NULL CHECK (json_valid(coverage_json) AND json_type(coverage_json) = 'object'),
  component_ids_json TEXT NOT NULL CHECK (json_valid(component_ids_json)
    AND json_type(component_ids_json) = 'array' AND json_array_length(component_ids_json) > 0),
  UNIQUE(generation_id,kind,family,language,method_version,qualifier)
) STRICT;
CREATE TABLE aid_entry (
  namespace_id INTEGER NOT NULL REFERENCES index_namespace(id),
  key TEXT NOT NULL,
  shard_id INTEGER NOT NULL REFERENCES object(index_id),
  byte_offset INTEGER NOT NULL CHECK (byte_offset >= 0),
  byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  PRIMARY KEY(namespace_id,key,shard_id,byte_offset)
) STRICT, WITHOUT ROWID;
CREATE INDEX aid_entry_shard ON aid_entry(shard_id);
CREATE TABLE exact_key (
  namespace_id INTEGER NOT NULL REFERENCES index_namespace(id),
  key TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  positions BLOB NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count BETWEEN 1 AND 4096),
  PRIMARY KEY(namespace_id,key,ordinal),
  CHECK (length(positions) = hit_count * 20)
) STRICT, WITHOUT ROWID;

-- A package pins actual source evidence, not a per-record proof hash.
-- A stale held reference is omitted; external references never imply possession.
CREATE TABLE scope_package (
  generation_id INTEGER PRIMARY KEY REFERENCES scope_generation(index_id),
  subject TEXT NOT NULL
) STRICT;
CREATE TABLE package_entry (
  generation_id INTEGER NOT NULL REFERENCES scope_package(generation_id),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('held','external','not_held')),
  target_scope_id TEXT REFERENCES scope(id),
  target_shard_id INTEGER REFERENCES object(index_id),
  target_byte_offset INTEGER CHECK (target_byte_offset >= 0),
  target_byte_length INTEGER CHECK (target_byte_length > 0),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  external_locator TEXT,
  attribution TEXT NOT NULL,
  PRIMARY KEY(generation_id,ordinal),
  CHECK ((kind = 'held') = (target_scope_id IS NOT NULL)
    AND (kind = 'held') = (target_shard_id IS NOT NULL)
    AND (kind = 'held') = (target_byte_offset IS NOT NULL)
    AND (kind = 'held') = (target_byte_length IS NOT NULL)
    AND (kind = 'held') = (native_ref_json IS NOT NULL)
    AND (kind <> 'held') = (external_locator IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE TABLE scope_statement (
  generation_id INTEGER PRIMARY KEY REFERENCES scope_generation(index_id),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  approval_ref TEXT,
  scriptural_basis_json TEXT NOT NULL CHECK (json_valid(scriptural_basis_json)
    AND json_type(scriptural_basis_json) = 'array' AND json_array_length(scriptural_basis_json) > 0),
  shard_id INTEGER NOT NULL REFERENCES object(index_id),
  byte_offset INTEGER NOT NULL CHECK (byte_offset >= 0),
  byte_length INTEGER NOT NULL CHECK (byte_length > 0)
) STRICT;
CREATE INDEX scope_statement_shard ON scope_statement(shard_id);

-- Registered usable shards, including staging, without requiring receipts.
-- The anchor component is shared by the scope; other contributors are checked
-- in the namespace or source manifest before publication.
CREATE VIEW generation_shard AS
SELECT g.index_id AS generation_id,o.index_id AS shard_id,o.byte_count
FROM scope_generation g JOIN scope s ON s.id = g.scope_id
JOIN eligible_component c ON c.id = g.component_id AND c.source_id = s.source_id
JOIN object o ON o.scope_id = s.id AND o.component_id = c.id AND o.state = 'available'
WHERE g.index_id IS NOT NULL AND s.withdrawn = 0;

CREATE VIEW eligible_scope_generation AS
SELECT g.*,s.source_id,s.native_scope,c.source_revision_id
FROM scope_generation g JOIN scope s ON s.id = g.scope_id
JOIN eligible_component c ON c.id = g.component_id AND c.source_id = s.source_id
WHERE g.index_id IS NOT NULL AND s.withdrawn = 0
  AND length(g.quality_receipt) > 0 AND length(g.command_scope_receipt) > 0;
CREATE VIEW active_scope AS
SELECT g.index_id,g.scope_id,g.source_id,g.native_scope,g.generation,g.component_id,
  g.source_revision_id,g.reader_scheme_version,g.coordinate_version,g.format,g.basis_digest,
  g.capabilities_json,g.coverage_json,g.coverage_state,g.gap_reason,g.extent_order
FROM eligible_scope_generation g JOIN scope s ON s.id = g.scope_id
WHERE s.active_generation = g.generation;
CREATE VIEW active_source AS
SELECT s.* FROM source s WHERE EXISTS (SELECT 1 FROM active_scope g WHERE g.source_id = s.id);
CREATE VIEW active_book_route AS
SELECT r.*,g.scope_id,g.generation FROM book_route r JOIN active_scope g ON g.index_id = r.generation_id;
CREATE VIEW active_literary_unit AS
SELECT u.* FROM literary_unit u JOIN active_scope g ON g.index_id = u.generation_id
JOIN active_scope t ON t.index_id = u.target_generation_id;
CREATE VIEW active_unit_range AS
SELECT r.* FROM unit_range r JOIN active_literary_unit u ON u.id = r.unit_id
JOIN generation_shard o ON o.generation_id = u.target_generation_id AND o.shard_id = r.shard_id;
CREATE VIEW active_passage AS
SELECT p.generation_id,p.nrsva,p.native_ref,p.shard_id,p.byte_offset,p.byte_length,
  u.id AS unit_id
FROM passage p JOIN active_scope g ON g.index_id = p.generation_id
JOIN generation_shard o ON o.generation_id = p.generation_id AND o.shard_id = p.shard_id
LEFT JOIN active_literary_unit u ON u.id = p.unit_id AND u.target_generation_id = p.generation_id;
CREATE VIEW active_passage_mapping AS
SELECT m.* FROM passage_mapping m JOIN active_scope g ON g.index_id = m.generation_id
WHERE m.native_ref IS NULL OR EXISTS (SELECT 1 FROM active_passage p
  WHERE p.generation_id = m.generation_id AND p.native_ref = m.native_ref);
CREATE VIEW active_relationship AS
SELECT r.* FROM relationship r JOIN active_scope g ON g.index_id = r.generation_id
JOIN generation_shard o ON o.generation_id = r.generation_id AND o.shard_id = r.shard_id;
CREATE VIEW active_relationship_member AS
SELECT m.* FROM relationship_member m JOIN active_relationship r ON r.id = m.relationship_id;

CREATE VIEW eligible_namespace AS
SELECT n.* FROM index_namespace n
WHERE NOT EXISTS (SELECT 1 FROM json_each(n.component_ids_json) c
  WHERE c.type <> 'text' OR NOT EXISTS (SELECT 1 FROM eligible_component e WHERE e.id = c.value));
CREATE VIEW active_namespace AS
SELECT n.* FROM eligible_namespace n JOIN active_scope g ON g.index_id = n.generation_id;
CREATE VIEW active_aid_entry AS
SELECT e.* FROM aid_entry e JOIN active_namespace n ON n.id = e.namespace_id AND n.kind = 'aid'
JOIN generation_shard o ON o.generation_id = n.generation_id AND o.shard_id = e.shard_id;
CREATE VIEW active_exact_key AS
SELECT e.* FROM exact_key e JOIN active_namespace n ON n.id = e.namespace_id AND n.kind = 'positions';
CREATE VIEW active_scope_package AS
SELECT p.*,g.scope_id,g.generation FROM scope_package p JOIN active_scope g ON g.index_id = p.generation_id;
CREATE VIEW active_scope_statement AS
SELECT t.generation_id,g.scope_id,g.generation,t.name,t.version,t.scriptural_basis_json,
  t.shard_id,t.byte_offset,t.byte_length
FROM scope_statement t JOIN active_scope g ON g.index_id = t.generation_id
JOIN generation_shard o ON o.generation_id = t.generation_id AND o.shard_id = t.shard_id
WHERE length(t.approval_ref) > 0;

-- Common registered-range projection for exact held references and cleanup.
-- Group UNIONs to respect D1's compound-select limit.
CREATE VIEW active_evidence_range AS
SELECT generation_id,shard_id,byte_offset,byte_length FROM active_passage
UNION ALL SELECT n.generation_id,e.shard_id,e.byte_offset,e.byte_length
  FROM active_aid_entry e JOIN active_namespace n ON n.id = e.namespace_id
UNION ALL SELECT generation_id,shard_id,byte_offset,byte_length FROM active_relationship
UNION ALL SELECT generation_id,shard_id,byte_offset,byte_length FROM active_scope_statement
UNION ALL SELECT u.generation_id,r.shard_id,r.byte_offset,r.byte_length
  FROM active_unit_range r JOIN active_literary_unit u ON u.id = r.unit_id;
CREATE VIEW active_package_entry AS
SELECT e.*,p.scope_id,p.generation FROM package_entry e
JOIN active_scope_package p ON p.generation_id = e.generation_id
WHERE e.kind <> 'held' OR EXISTS (
  SELECT 1 FROM active_evidence_range r JOIN active_scope g ON g.index_id = r.generation_id
  WHERE g.scope_id = e.target_scope_id AND r.shard_id = e.target_shard_id
    AND r.byte_offset = e.target_byte_offset AND r.byte_length = e.target_byte_length);
CREATE VIEW active_object AS
SELECT o.index_id,o.id,o.scope_id,o.component_id,o.object_key,o.byte_count
FROM object o WHERE o.state = 'available'
  AND EXISTS (SELECT 1 FROM active_evidence_range r WHERE r.shard_id = o.index_id);
CREATE VIEW active_component AS
SELECT c.id,c.source_id,c.source_revision_id,c.component,c.origin,c.attribution_json,
  c.terms_basis,c.notices_json,c.restrictions_json,c.public_redistribution
FROM eligible_component c WHERE EXISTS (SELECT 1 FROM active_scope g WHERE g.component_id = c.id)
  OR EXISTS (SELECT 1 FROM active_namespace n,json_each(n.component_ids_json) a WHERE a.value = c.id);

-- All references, including staged unit ranges, protect their registered shards.
-- Maintain the existing Control projection of stable scope/generation/object IDs.
CREATE VIEW compact_reference AS
SELECT generation_id,shard_id FROM passage
UNION ALL SELECT n.generation_id,e.shard_id FROM aid_entry e JOIN index_namespace n ON n.id = e.namespace_id
UNION ALL SELECT generation_id,shard_id FROM relationship
UNION ALL SELECT generation_id,shard_id FROM scope_statement
UNION ALL SELECT generation_id,shard_id FROM (
  SELECT u.generation_id,r.shard_id FROM unit_range r JOIN literary_unit u ON u.id = r.unit_id
  UNION ALL SELECT generation_id,NULL FROM index_namespace
  UNION ALL SELECT generation_id,NULL FROM scope_package
  UNION ALL SELECT generation_id,NULL FROM literary_unit
  UNION ALL SELECT generation_id,NULL FROM passage_mapping
);
CREATE VIEW scope_reference AS
SELECT g.scope_id,g.generation,g.component_id,o.id AS object_id FROM compact_reference r
JOIN scope_generation g ON g.index_id = r.generation_id
LEFT JOIN object o ON o.index_id = r.shard_id;
CREATE TRIGGER object_protect_active BEFORE UPDATE OF state ON object
WHEN OLD.state = 'available' AND NEW.state = 'deleting' AND EXISTS (
  SELECT 1 FROM scope_reference r JOIN scope s ON s.id = r.scope_id
  WHERE r.object_id = OLD.id AND r.generation = s.active_generation)
BEGIN SELECT RAISE(ABORT, 'Object has active references'); END;

CREATE VIEW publishable_scope_generation AS
SELECT g.scope_id,g.generation FROM eligible_scope_generation g
WHERE NOT EXISTS (
  SELECT 1 FROM scope_reference r
  LEFT JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
  LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
  WHERE r.scope_id = g.scope_id AND r.generation = g.generation
    AND (c.id IS NULL OR (r.object_id IS NOT NULL AND o.id IS NULL)))
AND NOT EXISTS (SELECT 1 FROM index_namespace n WHERE n.generation_id = g.index_id
  AND NOT EXISTS (SELECT 1 FROM eligible_namespace e WHERE e.id = n.id))
AND NOT EXISTS (
  SELECT 1 FROM scope_statement t WHERE t.generation_id = g.index_id
  AND (COALESCE(length(t.approval_ref),0) = 0 OR EXISTS (
    SELECT 1 FROM scope_statement other JOIN active_scope a ON a.index_id = other.generation_id
    WHERE a.scope_id <> g.scope_id)))
AND NOT EXISTS (
  SELECT 1 FROM source s WHERE s.id = g.source_id AND (
    (s.kind = 'statement' AND NOT EXISTS (SELECT 1 FROM scope_statement t WHERE t.generation_id = g.index_id))
    OR (s.kind = 'package' AND NOT EXISTS (SELECT 1 FROM scope_package p WHERE p.generation_id = g.index_id))))
AND (g.coverage_state IN ('known_empty','missing','unresolved')
  OR EXISTS (SELECT 1 FROM compact_reference r WHERE r.generation_id = g.index_id)
  OR EXISTS (SELECT 1 FROM book_route r WHERE r.generation_id = g.index_id));
CREATE TRIGGER scope_publish BEFORE UPDATE OF active_generation,withdrawn ON scope
WHEN NEW.active_generation IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM publishable_scope_generation p WHERE p.scope_id = NEW.id AND p.generation = NEW.active_generation)
BEGIN SELECT RAISE(ABORT, 'Scope generation is not publishable'); END;

CREATE TRIGGER passage_shard_insert BEFORE INSERT ON passage
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = NEW.generation_id
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER relationship_shard_insert BEFORE INSERT ON relationship
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = NEW.generation_id
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER scope_statement_shard_insert BEFORE INSERT ON scope_statement
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = NEW.generation_id
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER unit_range_shard_insert BEFORE INSERT ON unit_range
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = (SELECT target_generation_id FROM literary_unit WHERE id = NEW.unit_id)
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER aid_entry_shard_insert BEFORE INSERT ON aid_entry
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = (SELECT generation_id FROM index_namespace WHERE id = NEW.namespace_id AND kind = 'aid')
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER passage_unit_insert BEFORE INSERT ON passage
WHEN NEW.unit_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM literary_unit u WHERE u.id = NEW.unit_id AND u.target_generation_id = NEW.generation_id)
BEGIN SELECT RAISE(ABORT, 'Unit targets another generation'); END;
CREATE TRIGGER passage_mapping_insert BEFORE INSERT ON passage_mapping
WHEN EXISTS (SELECT 1 FROM passage p WHERE p.generation_id = NEW.generation_id AND p.nrsva = NEW.nrsva)
BEGIN SELECT RAISE(ABORT, 'Reader anchor has an ordinary locator'); END;
CREATE TRIGGER passage_reader_insert BEFORE INSERT ON passage
WHEN NEW.nrsva IS NOT NULL AND EXISTS (
  SELECT 1 FROM passage_mapping m WHERE m.generation_id = NEW.generation_id AND m.nrsva = NEW.nrsva)
BEGIN SELECT RAISE(ABORT, 'Reader anchor has exceptional mappings'); END;
CREATE TRIGGER exact_key_namespace_insert BEFORE INSERT ON exact_key
WHEN NOT EXISTS (SELECT 1 FROM index_namespace n WHERE n.id = NEW.namespace_id AND n.kind = 'positions')
BEGIN SELECT RAISE(ABORT, 'Invalid occurrence namespace'); END;
CREATE TRIGGER active_statement_insert BEFORE INSERT ON scope_statement
WHEN EXISTS (SELECT 1 FROM active_scope g WHERE g.index_id = NEW.generation_id) AND (
  COALESCE(length(NEW.approval_ref),0) = 0 OR EXISTS (
    SELECT 1 FROM active_scope_statement t WHERE t.generation_id <> NEW.generation_id))
BEGIN SELECT RAISE(ABORT, 'Statement selection is not approved or unique'); END;

CREATE TRIGGER passage_shard_update BEFORE UPDATE ON passage
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = NEW.generation_id
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER relationship_shard_update BEFORE UPDATE ON relationship
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = NEW.generation_id
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER scope_statement_shard_update BEFORE UPDATE ON scope_statement
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = NEW.generation_id
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER unit_range_shard_update BEFORE UPDATE ON unit_range
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = (SELECT target_generation_id FROM literary_unit WHERE id = NEW.unit_id)
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER aid_entry_shard_update BEFORE UPDATE ON aid_entry
WHEN NOT EXISTS (SELECT 1 FROM generation_shard o
  WHERE o.generation_id = (SELECT generation_id FROM index_namespace WHERE id = NEW.namespace_id AND kind = 'aid')
    AND o.shard_id = NEW.shard_id AND NEW.byte_offset <= o.byte_count - NEW.byte_length)
BEGIN SELECT RAISE(ABORT, 'Unavailable or mismatched shard range'); END;

CREATE TRIGGER passage_unit_update BEFORE UPDATE ON passage
WHEN NEW.unit_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM literary_unit u WHERE u.id = NEW.unit_id AND u.target_generation_id = NEW.generation_id)
BEGIN SELECT RAISE(ABORT, 'Unit targets another generation'); END;
CREATE TRIGGER passage_mapping_update BEFORE UPDATE ON passage_mapping
WHEN EXISTS (SELECT 1 FROM passage p WHERE p.generation_id = NEW.generation_id AND p.nrsva = NEW.nrsva)
BEGIN SELECT RAISE(ABORT, 'Reader anchor has an ordinary locator'); END;
CREATE TRIGGER passage_reader_update BEFORE UPDATE ON passage
WHEN NEW.nrsva IS NOT NULL AND EXISTS (
  SELECT 1 FROM passage_mapping m WHERE m.generation_id = NEW.generation_id AND m.nrsva = NEW.nrsva)
BEGIN SELECT RAISE(ABORT, 'Reader anchor has exceptional mappings'); END;
CREATE TRIGGER exact_key_namespace_update BEFORE UPDATE ON exact_key
WHEN NOT EXISTS (SELECT 1 FROM index_namespace n WHERE n.id = NEW.namespace_id AND n.kind = 'positions')
BEGIN SELECT RAISE(ABORT, 'Invalid occurrence namespace'); END;
CREATE TRIGGER active_statement_update BEFORE UPDATE ON scope_statement
WHEN EXISTS (SELECT 1 FROM active_scope g WHERE g.index_id = NEW.generation_id) AND (
  COALESCE(length(NEW.approval_ref),0) = 0 OR EXISTS (
    SELECT 1 FROM active_scope_statement t WHERE t.generation_id <> NEW.generation_id))
BEGIN SELECT RAISE(ABORT, 'Statement selection is not approved or unique'); END;
