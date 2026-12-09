import type {D1Database} from './d1.ts';

const ROUND = 25;
const ROWS = 500;
const RETAIN = 7 * 24 * 3600 * 1000;

/** Only active generations and still usable task pins protect staging. */
const PROTECTED = `EXISTS (SELECT 1 FROM scope s WHERE s.id = g.scope_id AND s.active_generation = g.generation)
OR EXISTS (SELECT 1 FROM control_task t WHERE t.state IN ('queued','running','paused','blocked','checked')
  AND json_extract(t.outcome_json, '$.scope_pin.scope_id') = g.scope_id
  AND json_extract(t.outcome_json, '$.scope_pin.generation') = g.generation
  AND (t.state <> 'checked' OR json_extract(t.outcome_json, '$.scope_pin.expected_scope_basis') IS (
    SELECT a.basis_digest FROM scope s LEFT JOIN scope_generation a
    ON a.scope_id = s.id AND a.generation = s.active_generation WHERE s.id = g.scope_id)))
OR EXISTS (SELECT 1 FROM control_task t, json_each(t.scope_json, '$.constraints.restore') r
  WHERE t.state IN ('queued','running','paused','blocked') AND json_extract(r.value,'$.scope_id')=g.scope_id
  AND json_extract(r.value,'$.generation')=g.generation)`;

// Keep generation identity as a tombstone. Delete in bounded pages, dependency-first.
const TABLES = [
  [
    'unit_text_range',
    'scope_id,generation,unit_key,span_piece,span_dependency_id,target_scope_id,target_generation,target_basis_digest,range_piece',
  ],
  ['passage', 'scope_id,generation,scheme,reference_key,role,unit_key,piece'],
  ['literary_unit', 'scope_id,generation,unit_key'],
  [
    'exact_key',
    'scope_id,generation,family,language,key,method_version,ordinal',
  ],
  ['package_entry', 'scope_id,generation,ordinal'],
  ['scope_package', 'scope_id,generation'],
  ['scope_statement', 'scope_id,generation'],
  ['book_route', 'scheme,book_alias,scope_id,generation'],
] as const;

export async function retireGenerations(db: D1Database, now: number) {
  // An interrupted or reactivated staging attempt starts its full retention period again.
  await db
    .prepare(
      `DELETE FROM control_generation_retirement WHERE retired = 0 AND
    EXISTS (SELECT 1 FROM scope_generation g WHERE g.scope_id = control_generation_retirement.scope_id
    AND g.generation = control_generation_retirement.generation AND (${PROTECTED}))`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO control_generation_retirement(scope_id,generation,eligible_after)
    SELECT g.scope_id,g.generation,? FROM scope_generation g WHERE NOT (${PROTECTED})
    AND NOT EXISTS (SELECT 1 FROM control_generation_retirement r WHERE r.scope_id=g.scope_id AND r.generation=g.generation)
    LIMIT ?`,
    )
    .bind(now + RETAIN, ROUND)
    .run();
  await db
    .prepare(
      `UPDATE control_generation_retirement SET retired = 1 WHERE (scope_id,generation) IN (
    SELECT g.scope_id,g.generation FROM scope_generation g JOIN control_generation_retirement r
    ON r.scope_id=g.scope_id AND r.generation=g.generation WHERE r.retired=0 AND r.eligible_after<=?
    AND NOT (${PROTECTED}) LIMIT ?)`,
    )
    .bind(now, ROUND)
    .run();

  // For a retired target also discard obsolete projections of independent literary units;
  // their stable unit assertions and spans remain intact.
  const target = `EXISTS (SELECT 1 FROM control_generation_retirement r WHERE r.retired=1
    AND r.scope_id=t.target_scope_id AND r.generation=t.target_generation)`;
  const own = `EXISTS (SELECT 1 FROM control_generation_retirement r WHERE r.retired=1
    AND r.scope_id=t.scope_id AND r.generation=t.generation)`;
  let more = false;
  for (const [table, keys] of TABLES) {
    const predicate =
      table === 'unit_text_range' ? `(${own} OR ${target})` : own;
    const guard =
      table === 'literary_unit'
        ? 'AND NOT EXISTS (SELECT 1 FROM unit_text_range u WHERE u.scope_id=t.scope_id AND u.generation=t.generation AND u.unit_key=t.unit_key)'
        : table === 'scope_package'
          ? 'AND NOT EXISTS (SELECT 1 FROM package_entry p WHERE p.scope_id=t.scope_id AND p.generation=t.generation)'
          : '';
    const deleted = await db
      .prepare(
        `DELETE FROM ${table} WHERE (${keys}) IN
      (SELECT ${keys} FROM ${table} t WHERE ${predicate} ${guard} LIMIT ?)`,
      )
      .bind(ROWS)
      .run();
    more ||= deleted.meta.changes === ROWS;
  }
  return more;
}
