import type {Env} from './attempt.ts';
import type {D1Statement} from './d1.ts';
import {guard, taskOpen} from './guards.ts';
import type {TaskRef} from './publication.ts';
import {
  keysUnder,
  readRecord,
  saveRecord,
  withdrawalKey,
  type Withdrawal,
} from './records.ts';

/** Withdrawals (Maintenance Control To-Be §2, §4): the owner's removal of a source revision from
 *  current data. The durable record outside D1 is written first and stays authoritative: after a
 *  database restore the latest record of each subject is applied again, so a withdrawal is never
 *  lost to a rewind. Withdrawn components drop out of every active view and block publication;
 *  nothing is deleted here. Stored objects are only retired later by scheduled cleanup. */

const PREFIX = 'records/withdrawals/';

const sequenceOf = (key: string) => Number.parseInt(key.split('/').pop()!, 10);

/** The statements that make one withdrawal current in D1. Repeating them changes nothing. */
function statements(env: Env, task: TaskRef, w: Withdrawal): D1Statement[] {
  const {db} = env;
  return [
    guard(db, taskOpen(task.id, task.revision)),
    db
      .prepare(
        `INSERT INTO control_exclusion(source_or_component_id, decision_ref, task_id, revision, active)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(source_or_component_id, decision_ref) DO UPDATE SET active = excluded.active,
        revision = excluded.revision`,
      )
      .bind(
        w.subject,
        w.decision_ref,
        task.id,
        task.revision,
        w.active ? 1 : 0,
      ),
    // The latest decision alone decides: every earlier decision of the subject stays as history
    // but no longer excludes (a lift under a new decision lifts the original exclusion too).
    db
      .prepare(
        `UPDATE control_exclusion SET active = 0, revision = ?
      WHERE source_or_component_id = ? AND decision_ref <> ? AND active = 1`,
      )
      .bind(task.revision, w.subject, w.decision_ref),
    db
      .prepare(
        'UPDATE source_component SET withdrawn = ? WHERE source_revision_id = ?',
      )
      .bind(w.active ? 1 : 0, w.subject),
    guard(db, {
      sql: `NOT EXISTS (SELECT 1 FROM source_component WHERE source_revision_id = ? AND withdrawn <> ?)`,
      args: [w.subject, w.active ? 1 : 0],
    }),
  ];
}

/** The latest withdrawal record of a subject, if any. */
async function latest(env: Env, subject: string) {
  const keys = await keysUnder(env.records, `${PREFIX}${subject}/`);
  const key = keys[keys.length - 1];
  return key
    ? {
        sequence: sequenceOf(key),
        record: await readRecord<Withdrawal>(env.records, key),
      }
    : null;
}

/** Withdraw a source revision on the owner's decision, or lift that withdrawal on his later
 *  decision (`active` false). Repeating the same instruction reuses the record already stored. */
export async function withdraw(
  env: Env,
  task: TaskRef,
  subject: string,
  decision_ref: string,
  active = true,
): Promise<{state: 'withdrawn' | 'lifted' | 'blocked'; reason?: string}> {
  const known = await env.db
    .prepare(
      'SELECT 1 AS found FROM source_component WHERE source_revision_id = ? LIMIT 1',
    )
    .bind(subject)
    .first();
  if (!known) return {state: 'blocked', reason: 'no such source revision'};
  const earlier = await latest(env, subject);
  const same =
    earlier?.record?.active === active &&
    earlier.record.decision_ref === decision_ref &&
    earlier.record.task_id === task.id;
  const w: Withdrawal = {
    v: 1,
    subject,
    sequence: same ? earlier.sequence : (earlier?.sequence ?? 0) + 1,
    active,
    decision_ref,
    task_id: task.id,
    task_revision: task.revision,
  };
  await saveRecord(env.records, withdrawalKey(subject, w.sequence), w);
  try {
    await env.db.batch(statements(env, task, w));
  } catch (error) {
    return {
      state: 'blocked',
      reason:
        error instanceof Error ? error.message.slice(0, 200) : 'not applied',
    };
  }
  return {state: active ? 'withdrawn' : 'lifted'};
}

/** Apply the latest decision of every subject again after a database restore, a lift as well as
 *  a withdrawal. Returns the subjects applied. */
export async function reapplyWithdrawals(
  env: Env,
  task: TaskRef,
): Promise<string[]> {
  const latestBySubject = new Map<string, string>();
  for (const key of await keysUnder(env.records, PREFIX)) {
    const subject = key.slice(PREFIX.length).split('/').slice(0, -1).join('/');
    latestBySubject.set(subject, key);
  }
  const applied: string[] = [];
  for (const key of [...latestBySubject.values()].sort()) {
    const w = await readRecord<Withdrawal>(env.records, key);
    if (!w) continue;
    // A lifted subject is applied too: the restored database may still show it excluded.
    await env.db.batch(statements(env, task, w));
    applied.push(w.subject);
  }
  return applied;
}
