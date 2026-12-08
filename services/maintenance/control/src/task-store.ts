import {canonicalJson, type D1Database} from './d1.ts';
import type {Outcome, TaskRow} from './tasks.ts';

/** Revision-guarded task writes shared by progression and the publication step. Every task change
 *  advances its revision (a database rule), so an unchanged outcome is never rewritten: a status
 *  read or a repeated, already satisfied request writes nothing. */

export type Progress = {
  dispatched: string[];
  state: string;
  limitation?: string;
};

export const stop = (
  state: string,
  limitation?: string,
  dispatched: string[] = [],
) => ({dispatched, state, ...(limitation ? {limitation} : {})}) as Progress;

export const readTask = (db: D1Database, id: string) =>
  db
    .prepare('SELECT * FROM control_task WHERE id = ?')
    .bind(id)
    .first<TaskRow>();

export function addLimitation(outcome: Outcome, text: string) {
  if (!outcome.limitations.includes(text)) outcome.limitations.push(text);
}

/** Change the outcome of a task at the revision read. Notes are written only when something
 *  changes, except a block, which stops work. */
export async function setOutcome(
  db: D1Database,
  row: TaskRow,
  change: (outcome: Outcome) => void,
  state?: 'blocked',
) {
  const outcome = JSON.parse(row.outcome_json) as Outcome;
  change(outcome);
  const text = canonicalJson(outcome);
  if (!state && text === canonicalJson(JSON.parse(row.outcome_json))) return;
  const sql = state
    ? `UPDATE control_task SET state = 'blocked', revision = revision + 1, outcome_json = ? WHERE id = ? AND revision = ? AND state IN ('queued','running','checked')`
    : `UPDATE control_task SET revision = revision + 1, outcome_json = ? WHERE id = ? AND revision = ?`;
  await db.prepare(sql).bind(text, row.id, row.revision).run();
}

/** Move the task to a new state with its outcome, only from the revision read and an open state. */
export async function finishTask(
  db: D1Database,
  row: TaskRow,
  state: 'completed' | 'checked' | 'blocked',
  change: (outcome: Outcome) => void,
  receipts?: {quality_ref: string; scope_ref: string},
) {
  const outcome = JSON.parse(row.outcome_json) as Outcome;
  change(outcome);
  await db
    .prepare(
      `UPDATE control_task SET state = ?, revision = revision + 1, outcome_json = ?,
    quality_ref = COALESCE(?, quality_ref), scope_ref = COALESCE(?, scope_ref)
    WHERE id = ? AND revision = ? AND state IN ('queued','running','checked')`,
    )
    .bind(
      state,
      canonicalJson(outcome),
      receipts?.quality_ref ?? null,
      receipts?.scope_ref ?? null,
      row.id,
      row.revision,
    )
    .run();
  return stop((await readTask(db, row.id))?.state ?? 'unknown');
}
