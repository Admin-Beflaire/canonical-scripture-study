import type {D1Database, D1Statement} from './d1.ts';

/** Guard conditions shared by every transaction that changes active evidence (Maintenance
 *  Control To-Be §4). Each is a boolean SQL expression with positional arguments; a guard
 *  statement aborts the whole batch when its expression is not true, so every write of a
 *  transaction can be bracketed, not only the first. */
export interface Condition {
  sql: string;
  args: unknown[];
}

/** The task still exists at the revision that was checked and is neither paused, cancelled,
 *  superseded nor finished. */
export const taskOpen = (id: string, revision: number): Condition => ({
  sql: `EXISTS (SELECT 1 FROM control_task WHERE id = ? AND revision = ?
    AND state IN ('queued','running','checked'))`,
  args: [id, revision],
});

export const attemptOpen = (attemptId: string): Condition => ({
  sql: `EXISTS (SELECT 1 FROM control_attempt WHERE attempt_id = ? AND state = 'intended')`,
  args: [attemptId],
});

/** The scope is not withdrawn and its active generation has exactly this basis (null: none is
 *  active yet), so a stale change finds a different basis and fails. */
export const activeBasis = (
  scope: string,
  basis: string | null,
): Condition => ({
  sql: `EXISTS (SELECT 1 FROM scope s WHERE s.id = ? AND s.withdrawn = 0
    AND COALESCE((SELECT g.basis_digest FROM scope_generation g
      WHERE g.scope_id = s.id AND g.generation = s.active_generation), '') = ?)`,
  args: [scope, basis ?? ''],
});

/** The active generation of the scope is this one. */
export const isActive = (scope: string, generation: number): Condition => ({
  sql: 'EXISTS (SELECT 1 FROM scope WHERE id = ? AND active_generation = ?)',
  args: [scope, generation],
});

/** The generation carries this basis and either no receipts yet or exactly these. */
export const generationBasis = (
  scope: string,
  generation: number,
  basis: string,
  quality: string,
  command: string,
): Condition => ({
  sql: `EXISTS (SELECT 1 FROM scope_generation g WHERE g.scope_id = ? AND g.generation = ?
    AND g.basis_digest = ? AND ((g.quality_receipt IS NULL AND g.command_scope_receipt IS NULL)
      OR (g.quality_receipt = ? AND g.command_scope_receipt = ?)))`,
  args: [scope, generation, basis, quality, command],
});

/** The generation carries exactly these receipts. */
export const receipted = (
  scope: string,
  generation: number,
  quality: string,
  command: string,
): Condition => ({
  sql: `EXISTS (SELECT 1 FROM scope_generation WHERE scope_id = ? AND generation = ?
    AND quality_receipt = ? AND command_scope_receipt = ?)`,
  args: [scope, generation, quality, command],
});

/** No current exclusion names the generation's component, its source or its source revision. */
export const notExcluded = (scope: string, generation: number): Condition => ({
  sql: `NOT EXISTS (SELECT 1 FROM scope_generation g
    JOIN source_component c ON c.id = g.component_id
    JOIN control_exclusion x ON x.active = 1
      AND x.source_or_component_id IN (c.id, c.source_id, c.source_revision_id)
    WHERE g.scope_id = ? AND g.generation = ?)`,
  args: [scope, generation],
});

/** The generation now carries exactly this basis. */
export const basisIs = (
  scope: string,
  generation: number,
  basis: string,
): Condition => ({
  sql: `EXISTS (SELECT 1 FROM scope_generation WHERE scope_id = ? AND generation = ?
    AND basis_digest = ?)`,
  args: [scope, generation, basis],
});

export const attemptCommitted = (attemptId: string): Condition => ({
  sql: `EXISTS (SELECT 1 FROM control_attempt WHERE attempt_id = ? AND state = 'committed')`,
  args: [attemptId],
});

/** The previous statement of the batch changed exactly this many rows. */
export const changed = (rows: number): Condition => ({
  sql: 'changes() = ?',
  args: [rows],
});

/** One guard statement: abort the batch unless every condition holds. */
export function guard(db: D1Database, ...conditions: Condition[]): D1Statement {
  return db
    .prepare(
      `INSERT INTO control_guard(ok) SELECT (${conditions.map(c => c.sql).join(' AND ')})`,
    )
    .bind(...conditions.flatMap(c => c.args));
}
