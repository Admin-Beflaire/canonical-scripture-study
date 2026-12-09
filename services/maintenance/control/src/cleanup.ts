import {reportError} from '../../../../packages/shared/src/error-record.ts';
import type {Env} from './attempt.ts';
import {retireGenerations} from './retire-generations.ts';
import {deletionKey, keysUnder, readRecord, saveRecord} from './records.ts';

/** Scheduled object cleanup (Maintenance Control To-Be §4). An object is deleted only through a
 *  guarded claim, never by a scan of the serving bucket:
 *  1. mark: an available object that no active or newer generation refers to gets a
 *     `retire_after` time, so readers and recovery keep what they may still need;
 *  2. claim: `available` becomes `deleting` only when that time has passed and nothing active or
 *     newer refers to it; the database triggers refuse a claim on an active reference;
 *  3. delete: the claim is stored outside D1, the bytes are deleted and their absence confirmed;
 *  4. retire: `deleting` becomes `retired`. The row and its key stay: a key is never reused.
 *  Each round does a bounded amount of work and can be repeated. A failure leaves the object
 *  `deleting`, which no publication accepts, and is finished by the next round. */

const RETAIN_MS = 7 * 24 * 3600 * 1000;
const PER_ROUND = 25;

/** Referred to by the active generation of a scope or by any generation staged after it. */
const PROTECTED = `EXISTS (SELECT 1 FROM scope_reference r JOIN scope s ON s.id = r.scope_id
  WHERE r.object_id = o.id AND NOT EXISTS (
    SELECT 1 FROM control_generation_retirement g WHERE g.scope_id=r.scope_id AND g.generation=r.generation AND g.retired=1))`;

export interface Tidied {
  marked: number;
  claimed: number;
  retired: number;
  /** Claimed objects whose bytes are not confirmed gone yet. */
  pending: number;
  more: boolean;
}

interface Row {
  id: string;
  object_key: string;
}

/** Give unreferenced available objects their retirement time. */
async function mark(env: Env, now: number) {
  const done = await env.db
    .prepare(
      `UPDATE object AS o SET retire_after = ? WHERE o.id IN (
      SELECT o.id FROM object o WHERE o.state = 'available' AND o.retire_after IS NULL
        AND NOT ${PROTECTED} LIMIT ?)`,
    )
    .bind(now + RETAIN_MS, PER_ROUND)
    .run();
  return done.meta.changes ?? 0;
}

/** The guarded claim: true when this call moved the object to `deleting`. */
async function claim(env: Env, id: string, now: number) {
  try {
    const done = await env.db
      .prepare(
        `UPDATE object AS o SET state = 'deleting' WHERE o.id = ? AND o.state = 'available'
      AND o.retire_after <= ? AND NOT ${PROTECTED}`,
      )
      .bind(id, now)
      .run();
    return (done.meta.changes ?? 0) === 1;
  } catch {
    return false;
  }
}

/** Delete the bytes of a claimed object and retire it once their absence is confirmed. */
async function finish(env: Env, row: Row): Promise<boolean> {
  if (!env.objects?.remove) return false;
  try {
    await saveRecord(env.records, deletionKey(row.object_key), {
      v: 1,
      object_id: row.id,
      object_key: row.object_key,
    });
    await env.objects.remove([row.object_key]);
    if ((await env.objects.head(row.object_key)) !== null) return false;
    const done = await env.db
      .prepare(
        `UPDATE object SET state = 'retired' WHERE id = ? AND state = 'deleting'`,
      )
      .bind(row.id)
      .run();
    return (done.meta.changes ?? 0) === 1;
  } catch (error) {
    reportError(error, {
      tool: 'control',
      stage: 'cleanup',
      code: 'object_delete_failed',
    });
    return false;
  }
}

/** One bounded cleanup round. Never throws. */
export async function tidyObjects(env: Env, now = Date.now()): Promise<Tidied> {
  const out: Tidied = {
    marked: 0,
    claimed: 0,
    retired: 0,
    pending: 0,
    more: false,
  };
  try {
    out.more = await retireGenerations(env.db, now);
    const left = await env.db
      .prepare(
        `SELECT id, object_key FROM object WHERE state = 'deleting' LIMIT ?`,
      )
      .bind(PER_ROUND)
      .all<Row>();
    for (const row of left.results) await settle(env, row, out);
    out.marked = await mark(env, now);
    const due = await env.db
      .prepare(
        `SELECT o.id, o.object_key FROM object o WHERE o.state = 'available'
      AND o.retire_after <= ? AND NOT ${PROTECTED} ORDER BY o.retire_after LIMIT ?`,
      )
      .bind(now, PER_ROUND)
      .all<Row>();
    for (const row of due.results)
      if (await claim(env, row.id, now)) {
        out.claimed += 1;
        await settle(env, row, out);
      }
    out.more ||= out.marked === PER_ROUND || due.results.length === PER_ROUND;
  } catch (error) {
    reportError(error, {
      tool: 'control',
      stage: 'cleanup',
      code: 'cleanup_failed',
    });
  }
  return out;
}

async function settle(env: Env, row: Row, out: Tidied) {
  if (await finish(env, row)) out.retired += 1;
  else out.pending += 1;
}

/** After a restore: an object whose deletion was started must not be served from the restored
 *  database, whatever state that database still shows. Returns scopes that referred to one. */
export async function reconcileDeletions(env: Env): Promise<string[]> {
  const hit: string[] = [];
  for (const key of await keysUnder(env.records, 'records/deletions/')) {
    const record = await readRecord<{object_key: string}>(env.records, key);
    if (!record) continue;
    const row = await env.db
      .prepare('SELECT id, state FROM object WHERE object_key = ?')
      .bind(record.object_key)
      .first<{id: string; state: string}>();
    if (!row || row.state !== 'available') continue;
    // Withhold first: the claim itself is refused for an active reference.
    const scopes = await env.db
      .prepare(
        `SELECT DISTINCT r.scope_id AS id FROM scope_reference r JOIN scope s ON s.id = r.scope_id
      WHERE r.object_id = ? AND r.generation = s.active_generation`,
      )
      .bind(row.id)
      .all<{id: string}>();
    for (const scope of scopes.results) {
      await env.db
        .prepare('UPDATE scope SET active_generation = NULL WHERE id = ?')
        .bind(scope.id)
        .run();
      hit.push(scope.id);
    }
    await env.db
      .prepare(
        `UPDATE object SET state = 'deleting' WHERE id = ? AND state = 'available'`,
      )
      .bind(row.id)
      .run();
  }
  return hit;
}
