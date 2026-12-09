-- Maintenance-private exact original registration; serving views expose no locator.
CREATE TABLE control_original (
  component_id TEXT PRIMARY KEY REFERENCES source_component(id),
  locator TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  upstream_basis TEXT NOT NULL,
  route TEXT NOT NULL
) STRICT;

CREATE TRIGGER control_original_immutable BEFORE UPDATE ON control_original
BEGIN SELECT RAISE(ABORT, 'Original identity is immutable'); END;

CREATE TRIGGER control_original_preserve BEFORE DELETE ON control_original
BEGIN SELECT RAISE(ABORT, 'Retain original registration'); END;

-- Generation tombstones distinguish reusable staging from bounded retirement.
CREATE TABLE control_generation_retirement (
  scope_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  eligible_after INTEGER NOT NULL,
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0,1)),
  PRIMARY KEY(scope_id, generation),
  FOREIGN KEY(scope_id, generation) REFERENCES scope_generation(scope_id, generation)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER scope_no_retired_generation BEFORE UPDATE OF active_generation ON scope
WHEN NEW.active_generation IS NOT NULL AND EXISTS (
  SELECT 1 FROM control_generation_retirement r
  WHERE r.scope_id = NEW.id AND r.generation = NEW.active_generation AND r.retired = 1)
BEGIN SELECT RAISE(ABORT, 'Generation retired'); END;
