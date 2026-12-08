import {validAnalysisReference} from './analysis-report.ts';
import {canonicalJson, sha256, type D1Database} from './d1.ts';
import {
  assertJobInput,
  contractErrors,
  CONTRACT_VERSION,
  SCOPE_CONTRACT_VERSION,
  type ArtifactRef,
  type JobInput,
  type JobResult,
} from './contracts.ts';
import {reportError} from '../../../../packages/shared/src/error-record.ts';
import type {Scope, TaskRow} from './tasks.ts';

/** Dispatch intent and receipt matching (Maintenance Control To-Be §3). The transport
 *  is one fixed, reviewed workflow; it receives only the job envelope. */
export interface WorkflowTransport {
  dispatch(input: JobInput): Promise<{run_id: string}>;
}

/** One unit of work, sized by Data Preparation. */
export interface UnitPlan {
  unit_id: string;
  kind: JobInput['kind'];
  manifest_revision: string;
  recipe_revision: string;
  native_extent: Record<string, unknown>;
  required_capabilities?: string[];
  dependency_refs?: ArtifactRef[];
  /** Unit-specific constraints: the scope pin, and the quality unit's candidate basis. */
  constraints?: Record<string, unknown>;
  /** A saved partial result of this unit to continue from (scoped units only). */
  checkpoint_ref?: ArtifactRef | null;
}
interface JobRow {
  task_id: string;
  task_revision: number;
  unit_id: string;
  attempt: number;
  kind: string;
  input_basis: string;
  run_id: string | null;
  state: string;
  result_ref: string | null;
}
export type DispatchResult =
  | {status: 'dispatched'; run_id: string; attempt: number}
  | {status: 'existing'; run_id: string | null; attempt: number; state: string}
  | {status: 'uncertain'; attempt: number; message: string}
  | {status: 'orphaned'; run_id: string; attempt: number; message: string}
  | {status: 'not_dispatchable'; message: string};

const DISPATCHABLE = new Set(['queued', 'running']);
const ACTIVE_JOB = new Set(['intended', 'dispatched', 'running']);

export function jobInput(
  task: TaskRow,
  unit: UnitPlan,
  attempt: number,
): JobInput {
  const scope = JSON.parse(task.scope_json) as Scope;
  // Scope preparation and its quality check run on the scoped envelope; fetching and analysing an
  // original keep the original one.
  const scoped = unit.kind === 'prepare' || unit.kind === 'quality';
  const input: JobInput = {
    contract_version: scoped ? SCOPE_CONTRACT_VERSION : CONTRACT_VERSION,
    task_id: task.id,
    task_revision: task.revision,
    unit_id: unit.unit_id,
    attempt,
    kind: unit.kind,
    basis_digest: task.basis_digest,
    input_refs: scope.inputs,
    manifest_revision: unit.manifest_revision,
    recipe_revision: unit.recipe_revision,
    native_extent: unit.native_extent,
    required_capabilities: unit.required_capabilities ?? scope.capabilities,
    dependency_refs: unit.dependency_refs ?? [],
    constraints: {...scope.constraints, ...(unit.constraints ?? {})},
    ...(scoped ? {checkpoint_ref: unit.checkpoint_ref ?? null} : {}),
  };
  assertJobInput(input);
  if (input.kind === 'quality' && input.required_capabilities.length === 0)
    throw new Error('Quality job must require at least one capability');
  return input;
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

/** The newest job of a unit, if it has any. */
async function latestJob(
  db: D1Database,
  taskId: string,
  unitId: string,
): Promise<JobRow | undefined> {
  const jobs = await db
    .prepare(
      'SELECT * FROM control_job WHERE task_id = ? AND unit_id = ? ORDER BY attempt DESC',
    )
    .bind(taskId, unitId)
    .all<JobRow>();
  return jobs.results[0];
}

/** Save the intent of a new attempt, only while the task is still at the expected revision. */
async function saveIntent(
  db: D1Database,
  task: TaskRow,
  unit: UnitPlan,
  attempt: number,
  inputBasis: string,
): Promise<boolean> {
  const intent = await db
    .prepare(
      `INSERT INTO control_job(task_id, task_revision, unit_id, attempt, kind, input_basis, state)
    SELECT ?, ?, ?, ?, ?, ?, 'intended' WHERE EXISTS (SELECT 1 FROM control_task WHERE id = ? AND revision = ?
      AND state IN ('queued','running')) ON CONFLICT DO NOTHING`,
    )
    .bind(
      task.id,
      task.revision,
      unit.unit_id,
      attempt,
      unit.kind,
      inputBasis,
      task.id,
      task.revision,
    )
    .run();
  return Boolean(intent.meta.changes);
}

/** Bind the run to the saved intent and start the task. */
async function confirmDispatch(
  db: D1Database,
  task: TaskRow,
  unit: UnitPlan,
  attempt: number,
  runId: string,
): Promise<DispatchResult> {
  const [confirmed] = await db.batch([
    db
      .prepare(
        `UPDATE control_job SET run_id = ?, state = 'dispatched' WHERE task_id = ? AND unit_id = ? AND attempt = ? AND state = 'intended'
      AND (SELECT state FROM control_task WHERE id = ?) NOT IN ('cancelled','superseded')`,
      )
      .bind(runId, task.id, unit.unit_id, attempt, task.id),
    db
      .prepare(
        `UPDATE control_task SET state = 'running', revision = revision + 1 WHERE id = ? AND revision = ? AND state = 'queued'`,
      )
      .bind(task.id, task.revision),
  ]);
  if (confirmed.meta.changes)
    return {status: 'dispatched', run_id: runId, attempt};
  // The run may already have confirmed itself through the state route while GitHub's reply was
  // on its way: that is the same, successful dispatch.
  const bound = await db
    .prepare(
      'SELECT run_id FROM control_job WHERE task_id = ? AND unit_id = ? AND attempt = ?',
    )
    .bind(task.id, unit.unit_id, attempt)
    .first<{run_id: string | null}>();
  if (bound?.run_id === runId)
    return {status: 'dispatched', run_id: runId, attempt};
  // The task was cancelled or superseded while the workflow was starting: the run exists but
  // has no job record, so the caller must ask the executor to cancel it.
  return {
    status: 'orphaned',
    run_id: runId,
    attempt,
    message:
      'The task was cancelled or superseded during dispatch. Ask the executor to cancel this run.',
  };
}

/** Save the intent first, then call the workflow. An unanswered call leaves the intent
 *  for reconciliation; it is never silently re-sent as a second attempt. */
export async function dispatchUnit(
  db: D1Database,
  transport: WorkflowTransport,
  taskId: string,
  expectedRevision: number,
  unit: UnitPlan,
): Promise<DispatchResult> {
  const task = await db
    .prepare('SELECT * FROM control_task WHERE id = ?')
    .bind(taskId)
    .first<TaskRow>();
  if (
    !task ||
    task.revision !== expectedRevision ||
    !DISPATCHABLE.has(task.state)
  )
    return {
      status: 'not_dispatchable',
      message: task
        ? `Task is ${task.state} at revision ${task.revision}.`
        : 'Unknown task.',
    };
  const latest = await latestJob(db, task.id, unit.unit_id);
  if (latest && (ACTIVE_JOB.has(latest.state) || latest.state === 'succeeded'))
    return {
      status: 'existing',
      run_id: latest.run_id,
      attempt: latest.attempt,
      state: latest.state,
    };
  const attempt = (latest?.attempt ?? 0) + 1;
  const input = jobInput(task, unit, attempt);
  const inputBasis = await sha256(canonicalJson(input));
  if (!(await saveIntent(db, task, unit, attempt, inputBasis)))
    return {
      status: 'not_dispatchable',
      message: 'Task or unit changed before dispatch.',
    };
  let runId: string;
  try {
    runId = (await transport.dispatch(input)).run_id;
    if (!RUN_ID.test(runId)) throw new Error('Invalid run identity');
  } catch (error) {
    reportError(error, {
      tool: 'control',
      stage: 'dispatch',
      code: 'dispatch_unconfirmed',
      outcome: 'uncertain',
      ids: {task: task.id, unit: unit.unit_id},
      counts: {attempt},
    });
    return {
      status: 'uncertain',
      attempt,
      message:
        'The workflow did not confirm the dispatch. The saved intent is reconciled before any new attempt.',
    };
  }
  return confirmDispatch(db, task, unit, attempt, runId);
}

export type ReceiptResult =
  | {status: 'accepted' | 'duplicate'; eligible: boolean; state: string}
  | {status: 'rejected'; reason: string};

/** Accept a result only when it matches the recorded dispatch exactly. Results for
 *  cancelled or superseded work are kept as diagnostics but are never eligible for promotion.
 *  A successful workflow run by itself is not evidence of any output. */
/** Why a result does not belong to the recorded dispatch, or null when it does. */
function dispatchMismatch(
  job: JobRow,
  task: TaskRow,
  result: JobResult,
): string | null {
  if (
    job.task_revision !== result.task_revision ||
    task.basis_digest !== result.basis_digest
  )
    return 'task revision or basis does not match';
  if (job.run_id === null)
    return 'dispatch not yet confirmed; reconcile the run first';
  if (job.run_id !== result.run_id) return 'run does not match the dispatch';
  return null;
}

/** Write the result and return the job state it ended in. Decided against the task state at
 *  the moment of writing: a late result for cancelled or superseded work is recorded as
 *  cancelled, never as success. Null when the job changed while recording. */
async function recordResult(
  db: D1Database,
  job: JobRow,
  result: JobResult,
  resultRef: string,
): Promise<string | null> {
  const update = await db
    .prepare(
      `UPDATE control_job SET
      state = CASE WHEN (SELECT state FROM control_task WHERE id = ?) IN ('cancelled','superseded') THEN 'cancelled' ELSE ? END,
      result_ref = ?, result_json = ?
    WHERE task_id = ? AND unit_id = ? AND attempt = ? AND state = ?`,
    )
    .bind(
      job.task_id,
      result.state,
      resultRef,
      canonicalJson(result),
      job.task_id,
      job.unit_id,
      job.attempt,
      job.state,
    )
    .run();
  if (!update.meta.changes) return null;
  const row = await db
    .prepare(
      'SELECT state FROM control_job WHERE task_id = ? AND unit_id = ? AND attempt = ?',
    )
    .bind(job.task_id, job.unit_id, job.attempt)
    .first<{state: string}>();
  return row!.state;
}

export async function acceptReceipt(
  db: D1Database,
  value: unknown,
  reportedCommit: string,
  workflowCommit: string,
): Promise<ReceiptResult> {
  const errors = contractErrors('job_result', value);
  if (errors.length)
    return {status: 'rejected', reason: `invalid envelope: ${errors[0]}`};
  const result = value as JobResult;
  if (
    !/^[0-9a-f]{40}$/.test(workflowCommit) ||
    reportedCommit !== workflowCommit
  )
    return {
      status: 'rejected',
      reason: 'commit does not match the reviewed workflow commit',
    };
  const job = await db
    .prepare(
      'SELECT * FROM control_job WHERE task_id = ? AND unit_id = ? AND attempt = ?',
    )
    .bind(result.task_id, result.unit_id, result.attempt)
    .first<JobRow>();
  const task = await db
    .prepare('SELECT * FROM control_task WHERE id = ?')
    .bind(result.task_id)
    .first<TaskRow>();
  if (!job || !task)
    return {status: 'rejected', reason: 'no matching dispatch'};
  const mismatch = dispatchMismatch(job, task, result);
  if (mismatch) return {status: 'rejected', reason: mismatch};
  const analysis = job.kind === 'analyse' && result.state === 'succeeded';
  if (
    analysis !== (result.analysis_report_ref !== undefined) ||
    (analysis && !validAnalysisReference(result.analysis_report_ref!))
  )
    return {status: 'rejected', reason: 'invalid analysis report reference'};
  const resultRef = `sha256:${await sha256(canonicalJson(result))}`;
  const live = !['cancelled', 'superseded'].includes(task.state);
  if (job.result_ref === resultRef)
    return {
      status: 'duplicate',
      eligible: live && job.state === 'succeeded',
      state: job.state,
    };
  if (['succeeded', 'failed', 'cancelled'].includes(job.state))
    return {
      status: 'rejected',
      reason: 'a different final result is already recorded',
    };
  const state = await recordResult(db, job, result, resultRef);
  if (state === null)
    return {
      status: 'rejected',
      reason: 'the job changed while recording; resend the receipt',
    };
  return {status: 'accepted', eligible: state === 'succeeded', state};
}
