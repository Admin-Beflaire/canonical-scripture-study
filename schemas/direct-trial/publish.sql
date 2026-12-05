-- Only the candidate loader may invoke this after checked, complete staging.
-- An unchanged/stale guard returns zero changes; the caller must check that exactly one row changed.
UPDATE scope
SET active_generation = :generation, current_revision = :revision,
    basis_json = :basis, capabilities_json = :capabilities, availability = 'available'
WHERE id = :scope_id AND active_generation IS :expected_generation
  AND current_revision IS :expected_revision AND availability <> 'withdrawn'
  AND :generation > COALESCE(active_generation, 0)
  AND (
    EXISTS (SELECT 1 FROM passage p WHERE p.scope_id = scope.id AND p.generation = :generation)
    OR EXISTS (SELECT 1 FROM exact_key k WHERE k.scope_id = scope.id AND k.generation = :generation)
  );
