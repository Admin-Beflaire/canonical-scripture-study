-- Target baseline: initialize a new empty D1 with this migration, not legacy data.
-- Historical 0001-0024 remain intact. Instance migration selection is deployment-owned.
-- Shared scope-evidence/1 and native-reference/1 define logical record identities.
-- Data declares records and guards; Maintenance owns validation, publication and cleanup.

CREATE TABLE source (
  id TEXT PRIMARY KEY NOT NULL,
  source_key TEXT NOT NULL UNIQUE,
  work_id TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  representation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  languages_json TEXT NOT NULL CHECK (json_valid(languages_json) AND json_type(languages_json) = 'array'),
  native_scheme TEXT NOT NULL,
  attribution_json TEXT NOT NULL CHECK (json_valid(attribution_json) AND json_type(attribution_json) = 'object'),
  textual_basis TEXT
) STRICT;

-- Rights apply to each exact revision and component, not a mutable source label.
CREATE TABLE source_component (
  id TEXT PRIMARY KEY NOT NULL,
  source_id TEXT NOT NULL REFERENCES source(id),
  source_revision_id TEXT NOT NULL,
  component TEXT NOT NULL,
  origin TEXT NOT NULL,
  input_identity TEXT NOT NULL,
  attribution_json TEXT NOT NULL CHECK (json_valid(attribution_json) AND json_type(attribution_json) = 'object'),
  terms_basis TEXT NOT NULL,
  notices_json TEXT NOT NULL CHECK (json_valid(notices_json) AND json_type(notices_json) = 'array'),
  restrictions_json TEXT NOT NULL CHECK (json_valid(restrictions_json) AND json_type(restrictions_json) = 'array'),
  admission_ref TEXT,
  retention_allowed INTEGER NOT NULL CHECK (retention_allowed IN (0, 1)),
  preparation_allowed INTEGER NOT NULL CHECK (preparation_allowed IN (0, 1)),
  both_hosts_eligible INTEGER NOT NULL CHECK (both_hosts_eligible IN (0, 1)),
  public_redistribution TEXT NOT NULL
    CHECK (public_redistribution IN ('allowed', 'not_allowed', 'unresolved')),
  visibility TEXT NOT NULL CHECK (visibility IN ('study', 'private')),
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK (withdrawn IN (0, 1)),
  UNIQUE(source_revision_id, component)
) STRICT;

CREATE TABLE scope (
  id TEXT PRIMARY KEY NOT NULL,
  source_id TEXT NOT NULL REFERENCES source(id),
  native_scope TEXT NOT NULL,
  active_generation INTEGER,
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK (withdrawn IN (0, 1)),
  UNIQUE(source_id, native_scope),
  FOREIGN KEY(id, active_generation) REFERENCES scope_generation(scope_id, generation),
  CHECK (withdrawn = 0 OR active_generation IS NULL)
) STRICT;

-- Generation-local coverage and basis: changing a candidate never rewrites active metadata.
CREATE TABLE scope_generation (
  scope_id TEXT NOT NULL REFERENCES scope(id),
  generation INTEGER NOT NULL CHECK (generation > 0),
  component_id TEXT NOT NULL REFERENCES source_component(id),
  reader_scheme_version TEXT,
  coordinate_version TEXT NOT NULL,
  format TEXT NOT NULL,
  basis_digest TEXT NOT NULL CHECK (length(basis_digest) = 64 AND basis_digest NOT GLOB '*[^0-9a-f]*'),
  capabilities_json TEXT NOT NULL CHECK (json_valid(capabilities_json) AND json_type(capabilities_json) = 'array'),
  coverage_json TEXT NOT NULL CHECK (json_valid(coverage_json) AND json_type(coverage_json) = 'object'),
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'partial', 'known_empty', 'missing', 'unresolved')),
  gap_reason TEXT,
  quality_receipt TEXT,
  command_scope_receipt TEXT,
  PRIMARY KEY(scope_id, generation),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL)
) STRICT, WITHOUT ROWID;

CREATE TABLE book_route (
  scheme TEXT NOT NULL,
  book_alias TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'partial', 'known_empty', 'missing', 'unresolved')),
  gap_reason TEXT,
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(scheme, book_alias, scope_id, generation),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL)
) STRICT, WITHOUT ROWID;

CREATE TABLE object (
  id TEXT PRIMARY KEY NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scope(id),
  component_id TEXT NOT NULL REFERENCES source_component(id),
  object_key TEXT NOT NULL UNIQUE CHECK (length(object_key) > 0),
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  format TEXT NOT NULL,
  input_method_digest TEXT NOT NULL CHECK (length(input_method_digest) = 64 AND input_method_digest NOT GLOB '*[^0-9a-f]*'),
  header_length INTEGER CHECK (header_length BETWEEN 1 AND byte_count),
  header_digest TEXT CHECK (length(header_digest) = 64 AND header_digest NOT GLOB '*[^0-9a-f]*'),
  state TEXT NOT NULL DEFAULT 'available'
    CHECK (state IN ('available', 'deleting', 'retired')),
  retire_after INTEGER CHECK (retire_after >= 0),
  CHECK ((header_length IS NULL) = (header_digest IS NULL))
) STRICT;

CREATE TABLE literary_unit (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES source_component(id),
  unit_key TEXT NOT NULL CHECK (length(unit_key) > 0),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  kind TEXT NOT NULL,
  direction TEXT NOT NULL,
  level TEXT,
  basis_json TEXT NOT NULL CHECK (json_valid(basis_json) AND json_type(basis_json) = 'object'),
  mapping_state TEXT NOT NULL CHECK (mapping_state IN ('exact', 'partial', 'reordered', 'composite', 'disputed', 'ambiguous', 'missing', 'unresolved')),
  uncertainty TEXT NOT NULL,
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'partial', 'known_empty', 'missing', 'unresolved')),
  gap_reason TEXT,
  object_id TEXT REFERENCES object(id),
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(scope_id, generation, unit_key),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (sha256 IS NULL)),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL),
  CHECK (native_ref_json IS NOT NULL),
  CHECK ((coverage_state IN ('available', 'partial')) = (object_id IS NOT NULL))
) STRICT, WITHOUT ROWID;

CREATE TABLE passage (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES source_component(id),
  scheme TEXT NOT NULL,
  reference_key TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN
    ('word_lines', 'superscription', 'notes', 'body', 'unit_link', 'unit_span')),
  unit_key TEXT NOT NULL DEFAULT '',
  piece INTEGER NOT NULL CHECK (piece >= 0),
  reference_ordinal INTEGER CHECK (reference_ordinal >= 0),
  native_order INTEGER CHECK (native_order >= 0),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  mapped_ref_json TEXT CHECK (json_valid(mapped_ref_json) AND json_type(mapped_ref_json) = 'object'),
  mapping_state TEXT NOT NULL CHECK (mapping_state IN ('exact', 'partial', 'reordered', 'composite', 'disputed', 'ambiguous', 'missing', 'unresolved')),
  mapping_basis TEXT NOT NULL,
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'partial', 'known_empty', 'missing', 'unresolved')),
  gap_reason TEXT,
  object_id TEXT REFERENCES object(id),
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  target_scheme TEXT,
  target_book TEXT,
  target_start TEXT,
  target_end TEXT,
  target_start_ordinal INTEGER CHECK (target_start_ordinal >= 0),
  target_end_ordinal INTEGER CHECK (target_end_ordinal >= target_start_ordinal),
  target_source_id TEXT,
  target_native_ref_json TEXT CHECK (json_valid(target_native_ref_json) AND json_type(target_native_ref_json) = 'object'),
  participant_role TEXT,
  PRIMARY KEY(scope_id, generation, scheme, reference_key, role, unit_key, piece),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (sha256 IS NULL)),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL),
  CHECK ((role IN ('unit_link', 'unit_span')) = (unit_key <> '')),
  CHECK (role IN ('unit_link', 'unit_span') OR
    (reference_ordinal IS NOT NULL AND native_order IS NOT NULL)),
  CHECK (role IN ('unit_link', 'unit_span') OR
    (coverage_state IN ('available', 'partial')) = (object_id IS NOT NULL)),
  CHECK (object_id IS NULL OR native_ref_json IS NOT NULL),
  CHECK (mapped_ref_json IS NULL OR (native_ref_json IS NOT NULL
    AND json_extract(mapped_ref_json, '$.source_revision_id') IS
      json_extract(native_ref_json, '$.source_revision_id')
    AND json_extract(mapped_ref_json, '$.coordinate_version') IS
      json_extract(native_ref_json, '$.coordinate_version'))),
  CHECK (role NOT IN ('unit_link', 'unit_span') OR object_id IS NULL),
  CHECK ((role = 'unit_span') = (target_scheme IS NOT NULL)
     AND (role = 'unit_span') = (target_book IS NOT NULL)
     AND (role = 'unit_span') = (target_start IS NOT NULL)
     AND (role = 'unit_span') = (target_end IS NOT NULL)
     AND (role = 'unit_span') = (participant_role IS NOT NULL)),
  CHECK ((target_start_ordinal IS NULL) = (target_end_ordinal IS NULL)),
  CHECK (role <> 'unit_span' OR mapping_state IN ('missing', 'unresolved', 'ambiguous')
     OR target_start_ordinal IS NOT NULL),
  CHECK (role = 'unit_span' OR (target_start_ordinal IS NULL
     AND target_source_id IS NULL AND target_native_ref_json IS NULL))
) STRICT, WITHOUT ROWID;

-- One ordered member per assertion and piece; links may address many references.
CREATE UNIQUE INDEX scope_unit_span ON passage(scope_id, generation, unit_key, piece)
  WHERE role = 'unit_span';

CREATE TABLE exact_key (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES source_component(id),
  family TEXT NOT NULL,
  language TEXT NOT NULL,
  key TEXT NOT NULL,
  method_version TEXT NOT NULL,
  qualifier_kind TEXT NOT NULL
    CHECK (qualifier_kind IN ('base', 'witness', 'edition', 'analysis', 'entry')),
  qualifier_id TEXT NOT NULL DEFAULT '',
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
    method_version, qualifier_kind, qualifier_id, ordinal),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (sha256 IS NULL)),
  CHECK (coverage_state NOT IN ('partial', 'missing', 'unresolved') OR length(gap_reason) > 0 AND gap_reason IS NOT NULL),
  CHECK ((qualifier_kind = 'base') = (qualifier_id = '')),
  CHECK ((kind = 'positions') = (positions IS NOT NULL)
     AND (kind = 'positions') = (hit_count IS NOT NULL)),
  CHECK ((kind = 'entry') = (native_ref_json IS NOT NULL)
     AND (kind = 'entry') = (object_id IS NOT NULL)),
  CHECK ((kind <> 'gap') = (coverage_state IN ('available', 'partial')))
) STRICT, WITHOUT ROWID;

-- Source references only; no saved answers or conclusions.
CREATE TABLE scope_package (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES source_component(id),
  subject TEXT NOT NULL,
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(scope_id, generation),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation)
) STRICT, WITHOUT ROWID;

CREATE TABLE package_entry (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('held', 'external', 'not_held')),
  target_scope_id TEXT REFERENCES scope(id),
  target_dependency_id TEXT CHECK (length(target_dependency_id) = 64 AND target_dependency_id NOT GLOB '*[^0-9a-f]*'),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  external_locator TEXT,
  attribution TEXT NOT NULL,
  PRIMARY KEY(scope_id, generation, ordinal),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_package(scope_id, generation),
  CHECK ((kind = 'held') = (target_scope_id IS NOT NULL)
     AND (kind = 'held') = (target_dependency_id IS NOT NULL)
     AND (kind = 'held') = (native_ref_json IS NOT NULL)
     AND (kind <> 'held') = (external_locator IS NOT NULL))
) STRICT, WITHOUT ROWID;

-- Owner approval identity is evidence, not authority manufactured by SQL.
CREATE TABLE scope_statement (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES source_component(id),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  approval_ref TEXT,
  scriptural_basis_json TEXT NOT NULL CHECK (json_valid(scriptural_basis_json) AND json_type(scriptural_basis_json) = 'array'
    AND json_array_length(scriptural_basis_json) > 0),
  native_ref_json TEXT CHECK (json_valid(native_ref_json) AND json_type(native_ref_json) = 'object'),
  object_id TEXT REFERENCES object(id),
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  dependency_id TEXT NOT NULL CHECK (length(dependency_id) = 64 AND dependency_id NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(scope_id, generation),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (sha256 IS NULL)),
  CHECK (object_id IS NOT NULL AND native_ref_json IS NOT NULL)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER scope_source_identity BEFORE UPDATE OF id, source_id, native_scope ON scope
BEGIN SELECT RAISE(ABORT, 'Scope identity is immutable'); END;

CREATE TRIGGER active_source_identity BEFORE UPDATE ON source
BEGIN SELECT RAISE(ABORT, 'Source identity is immutable'); END;

CREATE TRIGGER component_identity BEFORE UPDATE OF id, source_id, source_revision_id,
  component, input_identity, origin, attribution_json ON source_component
BEGIN SELECT RAISE(ABORT, 'Component identity is immutable'); END;

CREATE TRIGGER object_identity BEFORE UPDATE OF id, scope_id, component_id, object_key,
  byte_count, sha256, format, input_method_digest, header_length, header_digest ON object
BEGIN SELECT RAISE(ABORT, 'Object identity is immutable'); END;

-- Keep the key tombstone after deletion; never reissue an attempted-delete key.
CREATE TRIGGER object_no_reissue BEFORE INSERT ON object
WHEN EXISTS (SELECT 1 FROM object WHERE id = NEW.id OR object_key = NEW.object_key)
BEGIN SELECT RAISE(ABORT, 'Object identity already registered'); END;

CREATE TRIGGER scope_initial_state BEFORE INSERT ON scope
WHEN NEW.active_generation IS NOT NULL OR EXISTS (SELECT 1 FROM scope WHERE id = NEW.id
  OR (source_id = NEW.source_id AND native_scope = NEW.native_scope))
BEGIN SELECT RAISE(ABORT, 'Stage a new inactive scope'); END;

CREATE TRIGGER source_no_replace BEFORE INSERT ON source
WHEN EXISTS (SELECT 1 FROM source WHERE id = NEW.id OR source_key = NEW.source_key)
BEGIN SELECT RAISE(ABORT, 'Source identity already registered'); END;

CREATE TRIGGER component_no_replace BEFORE INSERT ON source_component
WHEN EXISTS (SELECT 1 FROM source_component WHERE id = NEW.id OR (
  source_revision_id = NEW.source_revision_id
  AND (source_id <> NEW.source_id OR component = NEW.component)))
BEGIN SELECT RAISE(ABORT, 'Component or revision identity already registered'); END;

CREATE TRIGGER object_keep_identity BEFORE DELETE ON object
BEGIN SELECT RAISE(ABORT, 'Retain object identity'); END;

CREATE TRIGGER object_lifecycle BEFORE UPDATE OF state ON object
WHEN NEW.state <> OLD.state AND NOT (
  (OLD.state = 'available' AND NEW.state = 'deleting')
  OR (OLD.state = 'deleting' AND NEW.state = 'retired'))
BEGIN SELECT RAISE(ABORT, 'Invalid object lifecycle'); END;

-- Internal eligibility views are not catalogue/read endpoints.
CREATE VIEW eligible_component AS
SELECT * FROM source_component
WHERE retention_allowed = 1 AND preparation_allowed = 1 AND both_hosts_eligible = 1
  AND visibility = 'study' AND withdrawn = 0 AND length(admission_ref) > 0;

CREATE VIEW eligible_scope_generation AS
SELECT g.*, s.source_id, s.native_scope, c.source_revision_id
FROM scope_generation g JOIN scope s ON s.id = g.scope_id
JOIN eligible_component c ON c.id = g.component_id AND c.source_id = s.source_id
WHERE s.withdrawn = 0 AND length(g.quality_receipt) > 0
  AND length(g.command_scope_receipt) > 0;

CREATE VIEW active_scope AS
SELECT g.scope_id, g.source_id, g.native_scope, g.generation, g.component_id,
  g.source_revision_id, g.reader_scheme_version, g.coordinate_version, g.format,
  g.basis_digest, g.capabilities_json, g.coverage_json, g.coverage_state, g.gap_reason
FROM eligible_scope_generation g JOIN scope s ON s.id = g.scope_id
WHERE s.active_generation = g.generation;

CREATE VIEW active_source AS
SELECT s.* FROM source s WHERE EXISTS
  (SELECT 1 FROM active_scope g WHERE g.source_id = s.id);

CREATE VIEW active_book_route AS
SELECT r.* FROM book_route r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation;

CREATE TRIGGER passage_object_insert BEFORE INSERT ON passage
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

CREATE TRIGGER passage_object_update BEFORE UPDATE ON passage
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

CREATE TRIGGER literary_unit_object_insert BEFORE INSERT ON literary_unit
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

CREATE TRIGGER literary_unit_object_update BEFORE UPDATE ON literary_unit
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

CREATE TRIGGER scope_statement_object_insert BEFORE INSERT ON scope_statement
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

CREATE TRIGGER scope_statement_object_update BEFORE UPDATE ON scope_statement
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

CREATE TRIGGER passage_unit_insert BEFORE INSERT ON passage
WHEN NEW.role IN ('unit_link', 'unit_span') AND NOT EXISTS (
  SELECT 1 FROM literary_unit u WHERE u.scope_id = NEW.scope_id
    AND u.generation = NEW.generation AND u.unit_key = NEW.unit_key
    AND u.component_id = NEW.component_id)
BEGIN SELECT RAISE(ABORT, 'Unknown structural assertion'); END;

CREATE TRIGGER passage_unit_update BEFORE UPDATE ON passage
WHEN NEW.role IN ('unit_link', 'unit_span') AND NOT EXISTS (
  SELECT 1 FROM literary_unit u WHERE u.scope_id = NEW.scope_id
    AND u.generation = NEW.generation AND u.unit_key = NEW.unit_key
    AND u.component_id = NEW.component_id)
BEGIN SELECT RAISE(ABORT, 'Unknown structural assertion'); END;

-- A correction may change a locator, but never silently retain its old
-- dependency identity. Canonical dependency hashing is the Shared contract.
CREATE TRIGGER book_route_dependency_update BEFORE UPDATE ON book_route
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scheme IS NOT OLD.scheme
  OR NEW.book_alias IS NOT OLD.book_alias
  OR NEW.scope_id IS NOT OLD.scope_id
  OR NEW.coverage_state IS NOT OLD.coverage_state
  OR NEW.gap_reason IS NOT OLD.gap_reason)
BEGIN SELECT RAISE(ABORT, 'Changed record requires a new dependency identity'); END;

CREATE TRIGGER passage_dependency_update BEFORE UPDATE ON passage
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scope_id IS NOT OLD.scope_id
  OR NEW.component_id IS NOT OLD.component_id
  OR NEW.scheme IS NOT OLD.scheme
  OR NEW.reference_key IS NOT OLD.reference_key
  OR NEW.role IS NOT OLD.role
  OR NEW.unit_key IS NOT OLD.unit_key
  OR NEW.piece IS NOT OLD.piece
  OR NEW.reference_ordinal IS NOT OLD.reference_ordinal
  OR NEW.native_order IS NOT OLD.native_order
  OR NEW.native_ref_json IS NOT OLD.native_ref_json
  OR NEW.mapped_ref_json IS NOT OLD.mapped_ref_json
  OR NEW.mapping_state IS NOT OLD.mapping_state
  OR NEW.mapping_basis IS NOT OLD.mapping_basis
  OR NEW.coverage_state IS NOT OLD.coverage_state
  OR NEW.gap_reason IS NOT OLD.gap_reason
  OR NEW.object_id IS NOT OLD.object_id
  OR NEW.byte_start IS NOT OLD.byte_start
  OR NEW.byte_length IS NOT OLD.byte_length
  OR NEW.sha256 IS NOT OLD.sha256
  OR NEW.target_scheme IS NOT OLD.target_scheme
  OR NEW.target_book IS NOT OLD.target_book
  OR NEW.target_start IS NOT OLD.target_start
  OR NEW.target_end IS NOT OLD.target_end
  OR NEW.target_start_ordinal IS NOT OLD.target_start_ordinal
  OR NEW.target_end_ordinal IS NOT OLD.target_end_ordinal
  OR NEW.target_source_id IS NOT OLD.target_source_id
  OR NEW.target_native_ref_json IS NOT OLD.target_native_ref_json
  OR NEW.participant_role IS NOT OLD.participant_role)
BEGIN SELECT RAISE(ABORT, 'Changed record requires a new dependency identity'); END;

CREATE TRIGGER literary_unit_dependency_update BEFORE UPDATE ON literary_unit
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scope_id IS NOT OLD.scope_id
  OR NEW.component_id IS NOT OLD.component_id
  OR NEW.unit_key IS NOT OLD.unit_key
  OR NEW.native_ref_json IS NOT OLD.native_ref_json
  OR NEW.kind IS NOT OLD.kind
  OR NEW.direction IS NOT OLD.direction
  OR NEW.level IS NOT OLD.level
  OR NEW.basis_json IS NOT OLD.basis_json
  OR NEW.mapping_state IS NOT OLD.mapping_state
  OR NEW.uncertainty IS NOT OLD.uncertainty
  OR NEW.coverage_state IS NOT OLD.coverage_state
  OR NEW.gap_reason IS NOT OLD.gap_reason
  OR NEW.object_id IS NOT OLD.object_id
  OR NEW.byte_start IS NOT OLD.byte_start
  OR NEW.byte_length IS NOT OLD.byte_length
  OR NEW.sha256 IS NOT OLD.sha256)
BEGIN SELECT RAISE(ABORT, 'Changed record requires a new dependency identity'); END;

CREATE TRIGGER exact_key_dependency_update BEFORE UPDATE ON exact_key
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scope_id IS NOT OLD.scope_id
  OR NEW.component_id IS NOT OLD.component_id
  OR NEW.family IS NOT OLD.family
  OR NEW.language IS NOT OLD.language
  OR NEW.key IS NOT OLD.key
  OR NEW.method_version IS NOT OLD.method_version
  OR NEW.qualifier_kind IS NOT OLD.qualifier_kind
  OR NEW.qualifier_id IS NOT OLD.qualifier_id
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

CREATE TRIGGER scope_statement_dependency_update BEFORE UPDATE ON scope_statement
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scope_id IS NOT OLD.scope_id
  OR NEW.component_id IS NOT OLD.component_id
  OR NEW.name IS NOT OLD.name
  OR NEW.version IS NOT OLD.version
  OR NEW.approval_ref IS NOT OLD.approval_ref
  OR NEW.scriptural_basis_json IS NOT OLD.scriptural_basis_json
  OR NEW.native_ref_json IS NOT OLD.native_ref_json
  OR NEW.object_id IS NOT OLD.object_id
  OR NEW.byte_start IS NOT OLD.byte_start
  OR NEW.byte_length IS NOT OLD.byte_length
  OR NEW.sha256 IS NOT OLD.sha256)
BEGIN SELECT RAISE(ABORT, 'Changed record requires a new dependency identity'); END;

CREATE TRIGGER scope_package_dependency_update BEFORE UPDATE ON scope_package
WHEN NEW.dependency_id = OLD.dependency_id AND (
  NEW.scope_id IS NOT OLD.scope_id
  OR NEW.component_id IS NOT OLD.component_id
  OR NEW.subject IS NOT OLD.subject)
BEGIN SELECT RAISE(ABORT, 'Changed record requires a new dependency identity'); END;

-- Common projection for publication and protected active object references.
CREATE VIEW scope_reference AS
SELECT scope_id, generation, component_id, object_id FROM passage
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM literary_unit
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM exact_key
UNION ALL
SELECT scope_id, generation, component_id, object_id FROM scope_statement
UNION ALL
SELECT scope_id, generation, component_id, NULL FROM scope_package;

CREATE TRIGGER object_protect_active BEFORE UPDATE OF state ON object
WHEN OLD.state = 'available' AND NEW.state = 'deleting' AND EXISTS (
  SELECT 1 FROM scope_reference r JOIN scope s ON s.id = r.scope_id
  WHERE r.object_id = OLD.id AND r.generation = s.active_generation)
BEGIN SELECT RAISE(ABORT, 'Object has active references'); END;

-- Complete candidate/receipt verification, expected basis and transactional outcome
-- are owned by Maintenance. This is the declarative last-line selection guard.
CREATE VIEW publishable_scope_generation AS
SELECT g.scope_id, g.generation FROM eligible_scope_generation g
WHERE NOT EXISTS (
  SELECT 1 FROM scope_reference r
  LEFT JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
  LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
  WHERE r.scope_id = g.scope_id AND r.generation = g.generation
    AND (c.id IS NULL OR (r.object_id IS NOT NULL AND o.id IS NULL)))
AND NOT EXISTS (
  SELECT 1 FROM passage p
  WHERE p.scope_id = g.scope_id AND p.generation = g.generation
    AND p.role IN ('unit_link', 'unit_span') AND NOT EXISTS (
      SELECT 1 FROM literary_unit u WHERE u.scope_id = p.scope_id
        AND u.generation = p.generation AND u.unit_key = p.unit_key
        AND u.component_id = p.component_id))
AND NOT EXISTS (
  SELECT 1 FROM scope_statement t
  WHERE t.scope_id = g.scope_id AND t.generation = g.generation
    AND (COALESCE(length(t.approval_ref), 0) = 0 OR EXISTS (
      SELECT 1 FROM scope_statement other JOIN scope s ON s.id = other.scope_id
      WHERE s.active_generation = other.generation AND s.id <> g.scope_id)))
AND NOT EXISTS (
  SELECT 1 FROM source s WHERE s.id = g.source_id AND (
    (s.kind = 'statement' AND NOT EXISTS (
      SELECT 1 FROM scope_statement t WHERE t.scope_id = g.scope_id
        AND t.generation = g.generation))
    OR (s.kind = 'package' AND NOT EXISTS (
      SELECT 1 FROM scope_package p WHERE p.scope_id = g.scope_id
        AND p.generation = g.generation))))
AND (g.coverage_state IN ('known_empty', 'missing', 'unresolved')
  OR EXISTS (SELECT 1 FROM scope_reference r
    WHERE r.scope_id = g.scope_id AND r.generation = g.generation)
  OR EXISTS (SELECT 1 FROM book_route r
    WHERE r.scope_id = g.scope_id AND r.generation = g.generation));

CREATE TRIGGER scope_publish BEFORE UPDATE OF active_generation, withdrawn ON scope
WHEN NEW.active_generation IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM publishable_scope_generation p
  WHERE p.scope_id = NEW.id AND p.generation = NEW.active_generation)
BEGIN SELECT RAISE(ABORT, 'Scope generation is not publishable'); END;

-- Statement insertion/correction in an already active scope cannot bypass
-- the singleton and approval constraint of the publication guard.
CREATE TRIGGER active_statement_insert BEFORE INSERT ON scope_statement
WHEN EXISTS (SELECT 1 FROM scope s WHERE s.id = NEW.scope_id
  AND s.active_generation = NEW.generation) AND (
  COALESCE(length(NEW.approval_ref), 0) = 0 OR EXISTS (
    SELECT 1 FROM scope_statement t JOIN scope s ON s.id = t.scope_id
    WHERE t.scope_id <> NEW.scope_id AND s.active_generation = t.generation))
BEGIN SELECT RAISE(ABORT, 'Statement selection is not approved or unique'); END;

CREATE TRIGGER active_statement_update BEFORE UPDATE ON scope_statement
WHEN EXISTS (SELECT 1 FROM scope s WHERE s.id = NEW.scope_id
  AND s.active_generation = NEW.generation) AND (
  COALESCE(length(NEW.approval_ref), 0) = 0 OR EXISTS (
    SELECT 1 FROM scope_statement t JOIN scope s ON s.id = t.scope_id
    WHERE t.scope_id <> NEW.scope_id AND s.active_generation = t.generation))
BEGIN SELECT RAISE(ABORT, 'Statement selection is not approved or unique'); END;

CREATE VIEW active_passage AS
SELECT r.* FROM passage r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
WHERE (r.object_id IS NULL OR o.id IS NOT NULL) AND (r.role NOT IN ('unit_link', 'unit_span') OR EXISTS (
  SELECT 1 FROM active_literary_unit u WHERE u.scope_id = r.scope_id
    AND u.generation = r.generation AND u.unit_key = r.unit_key
    AND u.component_id = r.component_id));

CREATE VIEW active_literary_unit AS
SELECT r.* FROM literary_unit r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
WHERE (r.object_id IS NULL OR o.id IS NOT NULL);

CREATE VIEW active_exact_key AS
SELECT r.* FROM exact_key r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
WHERE (r.object_id IS NULL OR o.id IS NOT NULL);

CREATE VIEW active_scope_statement AS
SELECT r.scope_id, r.generation, r.component_id, r.name, r.version,
  r.scriptural_basis_json, r.native_ref_json, r.object_id, r.byte_start,
  r.byte_length, r.sha256, r.dependency_id
FROM scope_statement r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id
LEFT JOIN object o ON o.id = r.object_id AND o.state = 'available'
WHERE (r.object_id IS NULL OR o.id IS NOT NULL) AND length(r.approval_ref) > 0;

CREATE VIEW active_scope_package AS
SELECT r.* FROM scope_package r JOIN active_scope g
  ON g.scope_id = r.scope_id AND g.generation = r.generation
JOIN eligible_component c ON c.id = r.component_id AND c.source_id = g.source_id;

CREATE VIEW active_dependency AS
SELECT scope_id, dependency_id FROM active_book_route
UNION ALL
SELECT scope_id, dependency_id FROM active_passage
UNION ALL
SELECT scope_id, dependency_id FROM active_literary_unit
UNION ALL
SELECT scope_id, dependency_id FROM active_exact_key;

CREATE VIEW active_package_entry AS
SELECT e.* FROM package_entry e JOIN active_scope_package p
  ON p.scope_id = e.scope_id AND p.generation = e.generation
WHERE e.kind <> 'held' OR EXISTS (
  SELECT 1 FROM active_dependency d
  WHERE d.scope_id = e.target_scope_id AND d.dependency_id = e.target_dependency_id);

-- Only objects and components reachable through active evidence are exposed.
-- Do not project admission/quality/command receipts or private input paths.
CREATE VIEW active_object AS
SELECT o.id, o.scope_id, o.component_id, o.object_key, o.byte_count, o.sha256,
  o.format, o.input_method_digest, o.header_length, o.header_digest
FROM object o WHERE o.state = 'available' AND (
  EXISTS (SELECT 1 FROM active_passage r WHERE r.object_id = o.id)
  OR EXISTS (SELECT 1 FROM active_literary_unit r WHERE r.object_id = o.id)
  OR EXISTS (SELECT 1 FROM active_exact_key r WHERE r.object_id = o.id)
  OR EXISTS (SELECT 1 FROM active_scope_statement r WHERE r.object_id = o.id));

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
  OR EXISTS (SELECT 1 FROM active_scope_package r WHERE r.component_id = c.id));
