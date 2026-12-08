import {
  markRejected,
  bound,
  markSettled,
  open,
  replay,
  settleDecided,
  settleScope,
  type Env,
} from './attempt.ts';
import {correctionStatements, type CorrectionBatch} from './correction.ts';
import {publishStatements, type TaskRef} from './publication.ts';
import {
  correctionKey,
  intentKey,
  keysUnder,
  readRecord,
  receiptKey,
  type Intent,
  type Receipt,
} from './records.ts';
import {reconcileDeletions} from './cleanup.ts';
import {reapplyWithdrawals} from './withdrawal.ts';

/** Recovery after a database restore (Maintenance Control To-Be §4): the records outside D1 say
 *  what was decided, the restored database says what it still has.
 *  - Current withdrawals are applied again first and stay authoritative.
 *  - Only attempts with a stored committed receipt are replayed, in the order of their bases and
 *    under the same guards; a rejected attempt can no longer commit; an attempt without a
 *    receipt gets one if D1 decided it, else it stays unresolved.
 *  - A scope with a committed attempt that cannot be replayed, or with an unresolved one, is
 *    withheld, never served half-restored and never opened to another publication. */

const PREFIX = 'records/intents/';

export interface Recovery {
  withdrawals: string[];
  replayed: string[];
  rejected: string[];
  /** Attempts with neither a stored outcome nor a decision in D1; their scope is withheld. */
  unresolved: string[];
  withheld: string[];
}

interface Known {
  intent: Intent;
  receipt: Receipt | null;
}

const scopeOf = (key: string) =>
  key.slice(PREFIX.length).split('/').slice(0, -1).join('/');

/** The intents of every scope with their receipts, grouped by scope. */
async function known(env: Env): Promise<Map<string, Known[]>> {
  const byScope = new Map<string, Known[]>();
  for (const key of await keysUnder(env.records, PREFIX)) {
    const intent = await readRecord<Intent>(env.records, key);
    if (!intent || key !== intentKey(intent.scope_id, intent.attempt_id))
      continue;
    const receipt = await readRecord<Receipt>(
      env.records,
      receiptKey(intent.scope_id, intent.attempt_id),
    );
    const list = byScope.get(scopeOf(key)) ?? [];
    list.push({intent, receipt});
    byScope.set(scopeOf(key), list);
  }
  return byScope;
}

const stateIn = async (env: Env, id: string) =>
  (
    await env.db
      .prepare('SELECT state FROM control_attempt WHERE attempt_id = ?')
      .bind(id)
      .first<{state: string}>()
  )?.state ?? null;

const activeBasisOf = async (env: Env, scope: string) =>
  (
    await env.db
      .prepare(
        `SELECT g.basis_digest AS basis FROM scope s JOIN scope_generation g
      ON g.scope_id = s.id AND g.generation = s.active_generation WHERE s.id = ?`,
      )
      .bind(scope)
      .first<{basis: string}>()
  )?.basis ?? null;

/** The attempt as it is recorded in the restored database: under the recovery task, with an
 *  attempt number not used there yet. */
async function underTask(
  env: Env,
  task: TaskRef,
  intent: Intent,
): Promise<Intent> {
  const last = await env.db
    .prepare(
      `SELECT COALESCE(MAX(attempt), 0) AS n FROM control_attempt
    WHERE task_id = ? AND task_revision = ? AND scope_id = ? AND kind = ?`,
    )
    .bind(task.id, task.revision, intent.scope_id, intent.kind)
    .first<{n: number}>();
  const existing = await env.db
    .prepare('SELECT attempt FROM control_attempt WHERE attempt_id = ?')
    .bind(intent.attempt_id)
    .first<{attempt: number}>();
  return {
    ...intent,
    task_id: task.id,
    task_revision: task.revision,
    attempt: existing?.attempt ?? (last?.n ?? 0) + 1,
  };
}

async function statementsOf(env: Env, task: TaskRef, intent: Intent) {
  if (intent.kind !== 'correct')
    return () => publishStatements(env, task, intent);
  const batch = await readRecord<CorrectionBatch>(
    env.records,
    correctionKey(intent.input_digest),
  );
  return batch ? () => correctionStatements(env, task, intent, batch) : null;
}

/** An attempt that cannot be settled stays open in D1: the one open attempt per scope then blocks
 *  every other publication of it until the owner has it repaired and resumes recovery. */
const holdOpen = async (env: Env, task: TaskRef, intent: Intent) =>
  void (await open(env, await underTask(env, task, intent)));

/** Replay committed attempts that the restored database lost, following the chain of bases from
 *  what is active now. Only an attempt whose stored receipt is the committed one of exactly this
 *  intent is replayed. Returns false when one cannot be replayed or placed in the chain; it is
 *  then held open and its scope is withheld. */
async function replayChain(
  env: Env,
  task: TaskRef,
  items: Known[],
  out: Recovery,
) {
  const pending = new Map<string, Intent>();
  for (const {intent, receipt} of items)
    if (
      receipt?.state === 'committed' &&
      (await stateIn(env, intent.attempt_id)) !== 'committed'
    ) {
      if (!(await bound(intent, receipt))) {
        await holdOpen(env, task, intent);
        return false;
      }
      pending.set(intent.attempt_id, intent);
    }
  let basis = await activeBasisOf(env, items[0].intent.scope_id);
  while (pending.size) {
    const next = [...pending.values()].find(
      i => (i.expected_basis ?? null) === basis,
    );
    if (!next) {
      await holdOpen(env, task, [...pending.values()][0]);
      return false;
    }
    pending.delete(next.attempt_id);
    const local = await underTask(env, task, next);
    const statements = await statementsOf(env, task, local);
    if (!statements) await holdOpen(env, task, next);
    if (!statements || !(await replay(env, local, statements)).committed)
      return false;
    // Its committed receipt was verified above, so the next link may open.
    await markSettled(env, local.attempt_id);
    out.replayed.push(next.attempt_id);
    basis = next.resulting_basis;
  }
  return true;
}

/** A stored rejection of exactly this intent is made final in D1, and the row is read back. */
const rejectedInD1 = async (
  env: Env,
  local: Intent,
  intent: Intent,
  receipt: Receipt,
) =>
  (await bound(intent, receipt)) &&
  !(await markRejected(env, local)) &&
  (await stateIn(env, local.attempt_id)) === 'rejected';

/** Settle the attempts that are not committed by receipt. A rejection stored for exactly that
 *  attempt can no longer commit. An attempt D1 decided gets its receipt. Without a bound receipt
 *  or a decision there is no proof either way: the attempt is kept open and reported unresolved.
 *  Returns whether every attempt is settled. */
async function settle(env: Env, task: TaskRef, items: Known[], out: Recovery) {
  let settled = true;
  const unresolved = (id: string) => {
    out.unresolved.push(id);
    settled = false;
  };
  for (const {intent, receipt} of items) {
    if (receipt?.state === 'committed') continue;
    const local = await underTask(env, task, intent);
    if (receipt) {
      if (await rejectedInD1(env, local, intent, receipt)) {
        await markSettled(env, local.attempt_id);
        out.rejected.push(intent.attempt_id);
      } else {
        await holdOpen(env, task, intent);
        unresolved(intent.attempt_id);
      }
      continue;
    }
    if (await open(env, local)) {
      unresolved(intent.attempt_id);
      continue;
    }
    const done = await settleDecided(env, local);
    if (done?.state === 'rejected') out.rejected.push(intent.attempt_id);
    else if (done?.state !== 'committed') unresolved(intent.attempt_id);
  }
  return settled;
}

/** The `validate_restore` step: reconcile every scope the records know. Safe to repeat. */
export async function recover(env: Env, task: TaskRef): Promise<Recovery> {
  const out: Recovery = {
    withdrawals: await reapplyWithdrawals(env, task),
    replayed: [],
    rejected: [],
    unresolved: [],
    withheld: [],
  };
  for (const [scope, items] of await known(env)) {
    // Receipts of decided attempts first: `open` refuses an attempt while one is unsettled.
    const before = await settleScope(env, scope);
    // Replay next: an open attempt without proof would block the replay of a proven one.
    const replayed = !before && (await replayChain(env, task, items, out));
    const settled = replayed && (await settle(env, task, items, out));
    const after = replayed && (await settleScope(env, scope));
    if (!replayed || !settled || after) {
      await env.db
        .prepare('UPDATE scope SET active_generation = NULL WHERE id = ?')
        .bind(scope)
        .run();
      out.withheld.push(scope);
    }
  }
  for (const scope of await reconcileDeletions(env))
    if (!out.withheld.includes(scope)) out.withheld.push(scope);
  return out;
}
