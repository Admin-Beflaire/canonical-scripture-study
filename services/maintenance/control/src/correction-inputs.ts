import type {Env} from './attempt.ts';
import type {ArtifactRef, JobResult} from './contracts.ts';
import {
  intentDigest,
  intentKey,
  readRecord,
  receiptKey,
  type Intent,
  type Receipt,
} from './records.ts';
import type {ScopePin} from './scope-check.ts';
import type {Scope, TaskRow} from './tasks.ts';

interface Attempt {
  attempt_id: string;
  task_id: string;
  kind: 'publish' | 'correct';
  expected_basis: string | null;
  intent_digest: string;
}

async function verifiedAttempt(
  env: Env,
  pin: ScopePin,
  basis: string,
  attempt: Attempt,
) {
  const [intent, receipt] = await Promise.all([
    readRecord<Intent>(
      env.records,
      intentKey(pin.scope_id, attempt.attempt_id),
    ),
    readRecord<Receipt>(
      env.records,
      receiptKey(pin.scope_id, attempt.attempt_id),
    ),
  ]);
  return !(
    !intent ||
    !receipt ||
    intent.resulting_basis !== basis ||
    intent.expected_basis !== attempt.expected_basis ||
    intent.kind !== attempt.kind ||
    intent.task_id !== attempt.task_id ||
    intent.scope_id !== pin.scope_id ||
    receipt.attempt_id !== attempt.attempt_id ||
    receipt.state !== 'committed' ||
    receipt.resulting_basis !== basis ||
    receipt.intent_digest !== attempt.intent_digest ||
    (await intentDigest(intent)) !== attempt.intent_digest
  );
}

async function preparedRefs(
  env: Env,
  taskId: string,
): Promise<ArtifactRef[] | null> {
  let built = await env.db
    .prepare('SELECT * FROM control_task WHERE id = ?')
    .bind(taskId)
    .first<TaskRow>();
  if (!built) return null;
  const scope = JSON.parse(built.scope_json) as Scope;
  if (typeof scope.constraints.candidate === 'string')
    built = await env.db
      .prepare('SELECT * FROM control_task WHERE id = ?')
      .bind(scope.constraints.candidate)
      .first<TaskRow>();
  if (!built) return null;
  const jobs = await env.db
    .prepare(
      `SELECT result_json FROM control_job WHERE task_id = ? AND state = 'succeeded'
      AND kind = 'prepare' AND result_json IS NOT NULL`,
    )
    .bind(built.id)
    .all<{result_json: string}>();
  return jobs.results.flatMap(
    job => (JSON.parse(job.result_json) as JobResult).output_refs,
  );
}

/** Verify the committed chain that supplies the active correction basis. Never use
 * a proposal solely because it was saved or a task says it completed. */
export async function correctionDependencies(
  env: Env,
  pin: ScopePin,
): Promise<ArtifactRef[] | string> {
  let basis = pin.expected_scope_basis;
  const refs = new Map<string, ArtifactRef>();
  const seen = new Set<string>();
  while (basis) {
    if (seen.has(basis) || seen.size >= 64)
      return 'Correction checkpoint chain is cyclic or too large; rebuild the scope';
    seen.add(basis);
    const attempts = await env.db
      .prepare(
        `SELECT attempt_id, task_id, kind, expected_basis, intent_digest FROM control_attempt
      WHERE scope_id = ? AND resulting_basis = ? AND state = 'committed' AND settled = 1
      AND kind IN ('publish', 'correct') LIMIT 2`,
      )
      .bind(pin.scope_id, basis)
      .all<Attempt>();
    if (attempts.results.length !== 1)
      return 'No unique committed checkpoint basis for the active scope';
    const attempt = attempts.results[0];
    if (!(await verifiedAttempt(env, pin, basis, attempt)))
      return 'Committed checkpoint has no matching durable intent and receipt';
    const prior = await preparedRefs(env, attempt.task_id);
    if (!prior) return 'Committed build task is missing';
    for (const ref of prior) refs.set(ref.artifact_id, ref);
    if (refs.size > 64)
      return 'Correction has too many retained operation dependencies; rebuild the scope';
    if (attempt.kind === 'publish') return [...refs.values()];
    basis = attempt.expected_basis;
  }
  return 'Active correction basis has no committed preparation chain';
}
