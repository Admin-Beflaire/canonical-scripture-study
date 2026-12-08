import {
  runAttempt,
  nextAttempt,
  type AttemptOutcome,
  type Env,
} from './attempt.ts';
import type {D1Statement} from './d1.ts';
import {
  activeBasis,
  attemptCommitted,
  attemptOpen,
  generationBasis,
  guard,
  isActive,
  notExcluded,
  receipted,
  taskOpen,
} from './guards.ts';
import {
  attemptId,
  deletionKey,
  intentKey,
  readRecord,
  type Intent,
} from './records.ts';

/** Guarded scope publication (Maintenance Control To-Be §4): a staged generation, or an earlier
 *  retained one (`restore`), becomes the active generation of exactly its own scope. Nothing
 *  else is copied or rewritten, and a candidate that is stale, cancelled, excluded or refers to
 *  an object that is being deleted fails inside the same transaction. */

export interface PublishSpec {
  scope_id: string;
  generation: number;
  kind: 'publish' | 'restore';
  /** The basis that must still be active: the one pinned when the build started. Omitted for a
   *  restore, which replaces whatever is active now. */
  expected_basis?: string | null;
  /** The quality receipt reference and Control's command-scope receipt for this candidate. */
  quality_receipt: string;
  command_scope_receipt: string;
}
export interface TaskRef {
  id: string;
  revision: number;
}

interface Candidate {
  basis_digest: string;
  quality_receipt: string | null;
  command_scope_receipt: string | null;
  active_basis: string | null;
}

/** The staged generation and the basis of what is active now. */
const candidateOf = (env: Env, spec: PublishSpec) =>
  env.db
    .prepare(
      `SELECT g.basis_digest, g.quality_receipt, g.command_scope_receipt,
      (SELECT a.basis_digest FROM scope_generation a
        WHERE a.scope_id = s.id AND a.generation = s.active_generation) AS active_basis
    FROM scope s JOIN scope_generation g ON g.scope_id = s.id AND g.generation = ?
    WHERE s.id = ?`,
    )
    .bind(spec.generation, spec.scope_id)
    .first<Candidate>();

/** What a generation reads is protected again: an earlier retirement time (a restored generation
 *  or an object a correction attaches) must not survive into the moment its last reference is
 *  dropped. */
export const renewReferences = (
  db: Env['db'],
  scope: string,
  generation: number,
): D1Statement =>
  db
    .prepare(
      `UPDATE object SET retire_after = NULL WHERE state = 'available' AND id IN
    (SELECT object_id FROM scope_reference WHERE scope_id = ? AND generation = ?)`,
    )
    .bind(scope, generation);

/** The statements of one publication. Each write is followed by a guard on its own result. */
export function publishStatements(
  env: Env,
  task: TaskRef,
  intent: Intent,
): D1Statement[] {
  const {db} = env;
  const scope = intent.scope_id;
  const generation = intent.generation!;
  const quality = intent.quality_ref!;
  const command = intent.scope_ref!;
  const basis = intent.resulting_basis;
  return [
    guard(
      db,
      taskOpen(task.id, task.revision),
      attemptOpen(intent.attempt_id),
      activeBasis(scope, intent.expected_basis),
      generationBasis(scope, generation, basis, quality, command),
      notExcluded(scope, generation),
    ),
    db
      .prepare(
        `UPDATE scope_generation SET quality_receipt = ?, command_scope_receipt = ?
      WHERE scope_id = ? AND generation = ? AND basis_digest = ?
        AND quality_receipt IS NULL AND command_scope_receipt IS NULL`,
      )
      .bind(quality, command, scope, generation, basis),
    guard(db, receipted(scope, generation, quality, command)),
    db
      .prepare(
        `UPDATE scope SET active_generation = ? WHERE id = ? AND withdrawn = 0
      AND COALESCE((SELECT g.basis_digest FROM scope_generation g
        WHERE g.scope_id = scope.id AND g.generation = scope.active_generation), '') = ?`,
      )
      .bind(generation, scope, intent.expected_basis ?? ''),
    guard(db, isActive(scope, generation)),
    renewReferences(db, scope, generation),
    db
      .prepare(
        `UPDATE control_attempt SET state = 'committed' WHERE attempt_id = ? AND state = 'intended'`,
      )
      .bind(intent.attempt_id),
    guard(db, attemptCommitted(intent.attempt_id)),
  ];
}

async function intentFor(
  env: Env,
  task: TaskRef,
  spec: PublishSpec,
  found: Candidate,
): Promise<Intent> {
  const attempt = await nextAttempt(
    env.db,
    task,
    spec.scope_id,
    spec.kind,
    found.basis_digest,
  );
  const id = await attemptId(
    spec.scope_id,
    task.id,
    task.revision,
    spec.kind,
    attempt,
  );
  // A repeat after a lost response keeps the intent stored then: the basis it expected was the
  // one active before it committed, not the one active now.
  const stored = await readRecord<Intent>(
    env.records,
    intentKey(spec.scope_id, id),
  );
  if (stored && stored.generation === spec.generation) return stored;
  return {
    v: 1,
    kind: spec.kind,
    scope_id: spec.scope_id,
    attempt_id: id,
    attempt,
    task_id: task.id,
    task_revision: task.revision,
    generation: spec.generation,
    input_digest: found.basis_digest,
    candidate_digest: found.basis_digest,
    expected_basis:
      spec.expected_basis === undefined
        ? found.active_basis
        : spec.expected_basis,
    resulting_basis: found.basis_digest,
    quality_ref: spec.quality_receipt,
    scope_ref: spec.command_scope_receipt,
  };
}

/** A key whose deletion was started is never served again, even where this database no longer
 *  knows it (a restore): the durable deletion record outside D1 decides. Each key once. */
export async function deletionStarted(
  env: Env,
  keys: Iterable<string>,
): Promise<boolean> {
  for (const key of new Set(keys))
    if ((await env.records.head(deletionKey(key))) !== null) return true;
  return false;
}

const keysOf = async (env: Env, spec: PublishSpec) =>
  (
    await env.db
      .prepare(
        `SELECT DISTINCT o.object_key FROM scope_reference r JOIN object o ON o.id = r.object_id
      WHERE r.scope_id = ? AND r.generation = ?`,
      )
      .bind(spec.scope_id, spec.generation)
      .all<{object_key: string}>()
  ).results.map(row => row.object_key);

/** Publish one scope generation. A restore must find the receipts it was published with. */
export async function publishScope(
  env: Env,
  task: TaskRef,
  spec: PublishSpec,
): Promise<AttemptOutcome> {
  const found = await candidateOf(env, spec);
  const none = {
    scope_id: spec.scope_id,
    attempt_id: '',
    state: 'blocked' as const,
  };
  if (!found) return {...none, reason: 'unknown scope generation'};
  const bound =
    found.quality_receipt !== null || found.command_scope_receipt !== null;
  if (
    bound &&
    (found.quality_receipt !== spec.quality_receipt ||
      found.command_scope_receipt !== spec.command_scope_receipt)
  )
    return {...none, reason: 'the generation carries other receipts'};
  if (spec.kind === 'restore' && !bound)
    return {...none, reason: 'only a published generation can be restored'};
  if (await deletionStarted(env, await keysOf(env, spec)))
    return {...none, reason: 'the generation reads an object being deleted'};
  const intent = await intentFor(env, task, spec, found);
  return runAttempt(env, intent, () => publishStatements(env, task, intent));
}

/** Publish the scopes of one task in the given order (sources before their dependent packages).
 *  Each scope is one atomic attempt; the first scope that does not commit stops the rest. */
export async function publishScopes(
  env: Env,
  task: TaskRef,
  specs: PublishSpec[],
): Promise<AttemptOutcome[]> {
  const outcomes: AttemptOutcome[] = [];
  for (const spec of specs) {
    const outcome = await publishScope(env, task, spec);
    outcomes.push(outcome);
    if (outcome.state !== 'committed') break;
  }
  return outcomes;
}
