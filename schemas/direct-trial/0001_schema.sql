-- Isolated direct-data trial only. Not in the production migration sequence.
CREATE TABLE source (
  id INTEGER PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  work_id TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  representation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  languages_json TEXT NOT NULL CHECK (json_valid(languages_json) AND json_type(languages_json) = 'array'),
  origin TEXT NOT NULL,
  attribution_json TEXT NOT NULL CHECK (json_valid(attribution_json)),
  admitted_components_json TEXT NOT NULL CHECK (json_valid(admitted_components_json)),
  format TEXT NOT NULL
) STRICT;

CREATE INDEX source_kind ON source(kind);

CREATE TABLE scope (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES source(id),
  native_scope TEXT NOT NULL,
  current_revision TEXT,
  basis_json TEXT CHECK (basis_json IS NULL OR json_valid(basis_json)),
  active_generation INTEGER CHECK (active_generation > 0),
  availability TEXT NOT NULL DEFAULT 'not_loaded'
    CHECK (availability IN ('not_loaded', 'available', 'withdrawn')),
  capabilities_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(capabilities_json) AND json_type(capabilities_json) = 'array'),
  UNIQUE(source_id, native_scope),
  CHECK ((availability = 'available') = (active_generation IS NOT NULL)),
  CHECK (active_generation IS NULL OR (current_revision IS NOT NULL AND basis_json IS NOT NULL))
) STRICT;

CREATE TABLE book_route (
  scheme TEXT NOT NULL,
  book_alias TEXT NOT NULL,
  scope_id INTEGER NOT NULL REFERENCES scope(id),
  generation INTEGER NOT NULL CHECK (generation > 0),
  PRIMARY KEY(scheme, book_alias, scope_id, generation)
) STRICT, WITHOUT ROWID;

CREATE INDEX book_route_scope ON book_route(scope_id, generation);

CREATE TABLE object (
  id INTEGER PRIMARY KEY,
  scope_id INTEGER NOT NULL REFERENCES scope(id),
  r2_key TEXT NOT NULL UNIQUE CHECK (length(r2_key) > 0),
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  input_revision TEXT NOT NULL,
  adapter_version TEXT NOT NULL,
  header_length INTEGER NOT NULL CHECK (header_length BETWEEN 0 AND byte_count),
  header_digest TEXT NOT NULL CHECK (length(header_digest) = 64),
  retire_after INTEGER,
  UNIQUE(scope_id, id)
) STRICT;

CREATE INDEX object_retirement ON object(scope_id, retire_after);

CREATE TABLE literary_unit (
  scope_id INTEGER NOT NULL REFERENCES scope(id),
  generation INTEGER NOT NULL CHECK (generation > 0),
  unit_key TEXT NOT NULL CHECK (length(unit_key) > 0),
  assertion_source TEXT NOT NULL,
  assertion_revision TEXT NOT NULL,
  native_identity TEXT NOT NULL,
  kind TEXT NOT NULL,
  level TEXT,
  basis_json TEXT NOT NULL CHECK (json_valid(basis_json)),
  uncertainty TEXT NOT NULL,
  evidence_object_id INTEGER,
  evidence_start INTEGER CHECK (evidence_start >= 0),
  evidence_length INTEGER CHECK (evidence_length > 0),
  evidence_digest TEXT CHECK (length(evidence_digest) = 64),
  PRIMARY KEY(scope_id, generation, unit_key),
  FOREIGN KEY(scope_id, evidence_object_id) REFERENCES object(scope_id, id),
  CHECK ((evidence_object_id IS NULL) = (evidence_start IS NULL)
     AND (evidence_object_id IS NULL) = (evidence_length IS NULL)
     AND (evidence_object_id IS NULL) = (evidence_digest IS NULL))
) STRICT, WITHOUT ROWID;

CREATE INDEX literary_unit_object ON literary_unit(evidence_object_id)
  WHERE evidence_object_id IS NOT NULL;

CREATE TABLE passage (
  scope_id INTEGER NOT NULL REFERENCES scope(id),
  generation INTEGER NOT NULL CHECK (generation > 0),
  scheme TEXT NOT NULL,
  reference_key TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('word_lines', 'notes', 'unit_link', 'unit_span')),
  unit_key TEXT NOT NULL DEFAULT '',
  piece INTEGER NOT NULL CHECK (piece >= 0),
  reference_ordinal INTEGER CHECK (reference_ordinal >= 0),
  native_order INTEGER CHECK (native_order >= 0),
  native_identity TEXT,
  mapping_state TEXT NOT NULL,
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'known_empty', 'missing', 'unresolved')),
  object_id INTEGER,
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  digest TEXT CHECK (length(digest) = 64),
  target_scheme TEXT,
  target_book TEXT,
  target_start TEXT,
  target_end TEXT,
  participant_role TEXT,
  PRIMARY KEY(scope_id, generation, scheme, reference_key, role, unit_key, piece),
  FOREIGN KEY(scope_id, object_id) REFERENCES object(scope_id, id),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (digest IS NULL)),
  CHECK ((role IN ('unit_link', 'unit_span')) = (unit_key <> '')),
  -- The target text's recorded delivery order includes explicit gaps; a gap has no invented native identity.
  CHECK (role NOT IN ('word_lines', 'notes') OR (reference_ordinal IS NOT NULL AND native_order IS NOT NULL)),
  CHECK (role NOT IN ('word_lines', 'notes') OR coverage_state <> 'available' OR object_id IS NOT NULL),
  CHECK (role NOT IN ('word_lines', 'notes') OR object_id IS NULL OR
    (native_identity IS NOT NULL AND native_order IS NOT NULL)),
  CHECK (role NOT IN ('unit_link', 'unit_span') OR
    (object_id IS NULL AND coverage_state = 'available')),
  CHECK ((role = 'unit_span') = (target_scheme IS NOT NULL)
     AND (role = 'unit_span') = (target_book IS NOT NULL)
     AND (role = 'unit_span') = (target_start IS NOT NULL)
     AND (role = 'unit_span') = (target_end IS NOT NULL)),
  CHECK (role = 'unit_span' OR participant_role IS NULL)
) STRICT, WITHOUT ROWID;

CREATE INDEX passage_object ON passage(object_id) WHERE object_id IS NOT NULL;
CREATE UNIQUE INDEX passage_unit_span ON passage(scope_id, generation, unit_key, piece)
  WHERE role = 'unit_span';
CREATE INDEX passage_reference_order ON passage(scope_id, generation, scheme, role, reference_ordinal)
  WHERE role = 'word_lines';

CREATE TABLE exact_key (
  scope_id INTEGER NOT NULL REFERENCES scope(id),
  generation INTEGER NOT NULL CHECK (generation > 0),
  family TEXT NOT NULL,
  language TEXT NOT NULL,
  key TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('positions', 'entry', 'gap')),
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('available', 'known_empty', 'missing', 'unresolved')),
  positions BLOB,
  hit_count INTEGER CHECK (hit_count >= 0),
  entry_identity TEXT,
  object_id INTEGER,
  byte_start INTEGER CHECK (byte_start >= 0),
  byte_length INTEGER CHECK (byte_length > 0),
  digest TEXT CHECK (length(digest) = 64),
  PRIMARY KEY(scope_id, generation, family, language, key, ordinal),
  FOREIGN KEY(scope_id, object_id) REFERENCES object(scope_id, id),
  CHECK ((object_id IS NULL) = (byte_start IS NULL)
     AND (object_id IS NULL) = (byte_length IS NULL)
     AND (object_id IS NULL) = (digest IS NULL)),
  CHECK ((kind = 'positions') = (positions IS NOT NULL)
     AND (kind = 'positions') = (hit_count IS NOT NULL)),
  CHECK ((kind = 'entry') = (entry_identity IS NOT NULL)
     AND (kind = 'entry') = (object_id IS NOT NULL)),
  CHECK (kind = 'gap' OR coverage_state = 'available'),
  CHECK (kind <> 'gap' OR coverage_state <> 'available')
) STRICT, WITHOUT ROWID;

CREATE INDEX exact_key_object ON exact_key(object_id) WHERE object_id IS NOT NULL;
