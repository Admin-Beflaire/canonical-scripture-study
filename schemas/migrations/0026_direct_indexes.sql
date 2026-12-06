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
