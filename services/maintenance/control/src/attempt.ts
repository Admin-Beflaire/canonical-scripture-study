import type {D1Database, D1Statement} from './d1.ts';
import {
  intentDigest,
  intentKey,
  readRecord,
  receiptKey,
  saveRecord,
  type Intent,
  type Receipt,
  type Terminal,
} from './records.ts';
import type {ObjectStore, RecordStore} from './store.ts';

/** What every guarded change needs: the database, the private records and the serving bucket. */
export interface Env {
  db: D1Database;
  records: RecordStore;
  objects: ObjectStore | null;
}
export interface AttemptOutcome {
  scope_id: string;
  attempt_id: string;
  /** `blocked`: another attempt of this scope is open, nothing was written.
   *  `unresolved`: no definitive outcome is established yet; the scope must be withheld or reconciled. */
  state: Terminal | 'blocked' | 'unresolved';
  reason?: string;
  resulting_basis?: string;
}

interface AttemptRow {
  state: 'intended' | 'committed' | 'rejected';
}

const limited = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 200);

const stateOf = (db: D1Database, id: string) =>
  db
    .prepare('SELECT state FROM control_attempt WHERE attempt_id = ?')
    .bind(id)
    .first<AttemptRow>();

/** The attempt number to use: the open or committed one again for the same result, a new one after
 *  a rejection or when the earlier commit made another result. */
export async function nextAttempt(
  db: D1Database,
  task: {id: string; revision: number},
  scope_id: string,
  kind: Intent['kind'],
  resulting_basis: string,
): Promise<number> {
  const last = await db
    .prepare(
      `SELECT attempt, state, resulting_basis FROM control_attempt WHERE task_id = ? AND task_revision = ?
    AND scope_id = ? AND kind = ? ORDER BY attempt DESC LIMIT 1`,
    )
    .bind(task.id, task.revision, scope_id, kind)
    .first<{attempt: number; state: string; resulting_basis: string}>();
  if (!last) return 1;
  const another =
    last.state === 'committed' && last.resulting_basis !== resulting_basis;
  return last.state === 'rejected' || another ? last.attempt + 1 : last.attempt;
}

/** Serialize attempts of one scope: the row is inserted only while the task is open, no other
 *  attempt of the scope is undecided and every decided one has its verified receipt (settled), all
 *  in the one guarded insert, so concurrent callers cannot both pass. Repeating the same attempt changes nothing. */
export async function open(env: Env, intent: Intent): Promise<string | null> {
  try {
    await env.db
      .prepare(
        `INSERT INTO control_attempt(attempt_id, scope_id, task_id, task_revision, kind, attempt,
      intent_digest, expected_basis, resulting_basis, state)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'intended'
    WHERE EXISTS (SELECT 1 FROM control_task WHERE id = ? AND revision = ?
      AND state IN ('queued','running','checked'))
    AND NOT EXISTS (SELECT 1 FROM control_attempt p WHERE p.scope_id = ? AND p.attempt_id <> ?
      AND p.state <> 'intended' AND p.settled = 0)
    ON CONFLICT(attempt_id) DO NOTHING`,
      )
      .bind(
        intent.attempt_id,
        intent.scope_id,
        intent.task_id,
        intent.task_revision,
        intent.kind,
        intent.attempt,
        await intentDigest(intent),
        intent.expected_basis,
        intent.resulting_basis,
        intent.task_id,
        intent.task_revision,
        intent.scope_id,
        intent.attempt_id,
      )
      .run();
  } catch (error) {
    return limited(error);
  }
  return null;
}

/** The stored receipt of a decided attempt is verified: later attempts of the scope may start. */
export const markSettled = (env: Env, attemptId: string) =>
  env.db
    .prepare(
      `UPDATE control_attempt SET settled = 1 WHERE attempt_id = ? AND state <> 'intended'`,
    )
    .bind(attemptId)
    .run();

/** The receipt is the terminal receipt of exactly this intent. */
export async function bound(intent: Intent, receipt: Receipt) {
  return (
    receipt.scope_id === intent.scope_id &&
    receipt.attempt_id === intent.attempt_id &&
    receipt.intent_digest === (await intentDigest(intent))
  );
}

/** Write the terminal receipt after reading the decided state back from D1. */
async function finish(
  env: Env,
  intent: Intent,
  state: Terminal,
  reason?: string,
): Promise<AttemptOutcome> {
  const receipt: Receipt = {
    v: 1,
    scope_id: intent.scope_id,
    attempt_id: intent.attempt_id,
    intent_digest: await intentDigest(intent),
    state,
    resulting_basis: state === 'committed' ? intent.resulting_basis : null,
    ...(reason ? {reason} : {}),
  };
  const base = {scope_id: intent.scope_id, attempt_id: intent.attempt_id};
  try {
    await saveRecord(
      env.records,
      receiptKey(intent.scope_id, intent.attempt_id),
      receipt,
    );
    await markSettled(env, intent.attempt_id);
  } catch (error) {
    return {
      ...base,
      state: 'unresolved',
      reason: `terminal receipt not stored: ${limited(error)}`,
    };
  }
  return {
    ...base,
    state,
    ...(reason ? {reason} : {}),
    ...(state === 'committed' ? {resulting_basis: intent.resulting_basis} : {}),
  };
}

/** An attempt D1 has already decided gets its terminal receipt, read back from D1. Null while D1
 *  has not decided it. This is the one reconciliation of a decided attempt, used when the next
 *  attempt of the scope starts and by recovery. */
export async function settleDecided(
  env: Env,
  intent: Intent,
): Promise<AttemptOutcome | null> {
  const row = await stateOf(env.db, intent.attempt_id);
  if (!row || row.state === 'intended') return null;
  return finish(
    env,
    intent,
    row.state,
    row.state === 'rejected' ? 'rejected earlier' : undefined,
  );
}

/** Every decided attempt of the scope (but `except`) gets its receipt stored and verified: a stored
 *  receipt must be the one of that attempt's intent and state; one that is missing is written from
 *  the state D1 decided. Returns why an attempt stays unsettled, or null. `open` refuses the next
 *  attempt while any decided attempt is unsettled, so this is only the repair. */
export async function settleScope(
  env: Env,
  scope_id: string,
  except = '',
): Promise<string | null> {
  const rows = await env.db
    .prepare(
      `SELECT attempt_id, state FROM control_attempt WHERE scope_id = ? AND attempt_id <> ?
    AND state <> 'intended' AND settled = 0 ORDER BY rowid`,
    )
    .bind(scope_id, except)
    .all<{attempt_id: string; state: string}>();
  for (const {attempt_id, state} of rows.results) {
    const receipt = await readRecord<Receipt>(
      env.records,
      receiptKey(scope_id, attempt_id),
    );
    const intent = await readRecord<Intent>(
      env.records,
      intentKey(scope_id, attempt_id),
    );
    if (!intent) {
      // A rejection before the intent was stored changed nothing; a commit always has its intent.
      if (state === 'committed')
        return 'an earlier committed attempt has no stored intent';
      await markSettled(env, attempt_id);
      continue;
    }
    if (receipt) {
      if (!(await bound(intent, receipt)) || receipt.state !== state)
        return 'an earlier attempt has a receipt that does not match it';
      await markSettled(env, attempt_id);
      continue;
    }
    const done = await settleDecided(env, intent);
    if (done?.state === 'unresolved')
      return `the previous attempt is not settled: ${done.reason ?? 'no receipt'}`;
  }
  return null;
}

/** A failed or lost transaction becomes a definitive rejection only through this guarded update:
 *  afterwards the same transaction can no longer commit. */
export async function reject(env: Env, intent: Intent, why: string) {
  const done = await env.db
    .prepare(
      `UPDATE control_attempt SET state = 'rejected' WHERE attempt_id = ? AND state = 'intended'`,
    )
    .bind(intent.attempt_id)
    .run();
  if (done.meta.changes) return finish(env, intent, 'rejected', why);
  const row = await stateOf(env.db, intent.attempt_id);
  if (row?.state === 'committed') return finish(env, intent, 'committed');
  if (row?.state === 'rejected') return finish(env, intent, 'rejected', why);
  return {
    scope_id: intent.scope_id,
    attempt_id: intent.attempt_id,
    state: 'unresolved' as const,
    reason: why,
  };
}

/** One publication attempt of one scope:
 *  1. a durable terminal receipt already settles it;
 *  2. the attempt is opened in D1 and its immutable intent stored outside D1;
 *  3. the guarded batch runs; every statement in it is guarded;
 *  4. the bound outcome is read back and the terminal receipt stored.
 *  A repeated call after a lost response reads the actual outcome before it does anything. */
export async function runAttempt(
  env: Env,
  intent: Intent,
  statements: () => D1Statement[],
): Promise<AttemptOutcome> {
  const base = {scope_id: intent.scope_id, attempt_id: intent.attempt_id};
  const settled = await readRecord<Receipt>(
    env.records,
    receiptKey(intent.scope_id, intent.attempt_id),
  );
  if (settled) return settledOutcome(env, intent, settled);
  const unsettled = await settleScope(env, intent.scope_id, intent.attempt_id);
  if (unsettled) return {...base, state: 'blocked', reason: unsettled};
  const refused = await open(env, intent);
  if (refused) return {...base, state: 'blocked', reason: refused};
  const row = await stateOf(env.db, intent.attempt_id);
  if (!row)
    return {
      ...base,
      state: 'blocked',
      reason: 'the task is not open or an earlier attempt is not settled',
    };
  try {
    await saveRecord(
      env.records,
      intentKey(intent.scope_id, intent.attempt_id),
      intent,
    );
  } catch (error) {
    return reject(env, intent, `intent not stored: ${limited(error)}`);
  }
  if (row.state === 'committed') return finish(env, intent, 'committed');
  if (row.state === 'rejected')
    return finish(env, intent, 'rejected', 'rejected earlier');
  try {
    await env.db.batch(statements());
  } catch (error) {
    return reject(env, intent, limited(error));
  }
  const after = await stateOf(env.db, intent.attempt_id);
  return after?.state === 'committed'
    ? finish(env, intent, 'committed')
    : reject(env, intent, 'the transaction did not commit');
}

/** A stored receipt is authoritative for a rejection; a committed one must also be in D1. */
async function settledOutcome(
  env: Env,
  intent: Intent,
  receipt: Receipt,
): Promise<AttemptOutcome> {
  const base = {scope_id: intent.scope_id, attempt_id: intent.attempt_id};
  if (receipt.intent_digest !== (await intentDigest(intent)))
    return {
      ...base,
      state: 'unresolved',
      reason: 'the receipt belongs to another intent',
    };
  const row = await stateOf(env.db, intent.attempt_id);
  if (row?.state === receipt.state) await markSettled(env, intent.attempt_id);
  if (receipt.state === 'rejected')
    return {
      ...base,
      state: 'rejected',
      ...(receipt.reason ? {reason: receipt.reason} : {}),
    };
  return row?.state === 'committed'
    ? {...base, state: 'committed', resulting_basis: intent.resulting_basis}
    : {
        ...base,
        state: 'unresolved',
        reason:
          'committed receipt without a committed D1 attempt; recover the scope',
      };
}

/** After a restore: make sure an attempt that was rejected outside D1 can never commit in it. */
export async function markRejected(
  env: Env,
  intent: Intent,
): Promise<string | null> {
  const refused = await open(env, intent);
  if (refused) return refused;
  await env.db
    .prepare(
      `UPDATE control_attempt SET state = 'rejected' WHERE attempt_id = ? AND state = 'intended'`,
    )
    .bind(intent.attempt_id)
    .run();
  return null;
}

/** Replay an attempt whose committed receipt is stored but whose commit the database lost. The
 *  guarded batch re-checks every condition; the stored receipt is never rewritten. A replay that
 *  does not commit leaves the attempt open, never rejected: its commit is proven, so the scope
 *  stays blocked and withheld until it is repaired. */
export async function replay(
  env: Env,
  intent: Intent,
  statements: () => D1Statement[],
): Promise<{committed: boolean; reason?: string}> {
  const refused = await open(env, intent);
  if (refused) return {committed: false, reason: refused};
  const row = await stateOf(env.db, intent.attempt_id);
  if (row?.state === 'committed') return {committed: true};
  if (row?.state === 'rejected')
    return {committed: false, reason: 'rejected in the restored database'};
  let reason = 'the replay did not commit';
  try {
    await env.db.batch(statements());
  } catch (error) {
    reason = limited(error);
  }
  if ((await stateOf(env.db, intent.attempt_id))?.state === 'committed')
    return {committed: true};
  return {committed: false, reason};
}
