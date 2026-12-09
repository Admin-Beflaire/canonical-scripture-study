import type {Env} from './attempt.ts';
import type {ArtifactRef, InputRef} from './contracts.ts';
import {batchDigest, batchProblem, type CorrectionBatch} from './correction.ts';
import {canonicalJson, sha256} from './d1.ts';
import type {PublishSpec} from './publication.ts';
import type {ObjectStore} from './store.ts';
import type {Scope} from './tasks.ts';

/** Command-scope check of a staged candidate (Maintenance Control To-Be §4, MC-03): Control's own
 *  check, separate from Preparation's quality check. The candidate is the generation this task
 *  pinned for its one scope: staged, not yet receipted, of the checked basis, and of a source
 *  revision the owner named. Anything else staged in D1 is neither published nor reported. */

export interface ScopePin {
  scope_id: string;
  generation: number;
  expected_scope_basis: string | null;
}
export interface ScopeCheck {
  problems: string[];
  specs: PublishSpec[];
  report: Record<string, unknown>;
}

const RECEIPT = /^receipt:[0-9a-f]{32}$/;

/** A private operation record Preparation saved: the stage, quality or correction output. */
export async function operationOf(
  objects: ObjectStore | null,
  ref: ArtifactRef,
): Promise<{
  operation: string;
  task_id: string | null;
  task_basis?: string;
  native_extent?: Record<string, unknown>;
  payload: Record<string, unknown>;
} | null> {
  const text = await objects?.read(
    `prepared/receipts/${ref.sha256}.json`,
    ref.byte_count,
  );
  if (!text || (await sha256Text(text)) !== ref.sha256) return null;
  try {
    const record = JSON.parse(text) as {
      format?: unknown;
      operation?: unknown;
      task_id?: unknown;
      task_basis?: string;
      native_extent?: Record<string, unknown>;
      payload?: unknown;
    };
    return record.format === 'direct-operation/1' &&
      typeof record.operation === 'string' &&
      record.payload &&
      typeof record.payload === 'object'
      ? {
          operation: record.operation,
          task_id: typeof record.task_id === 'string' ? record.task_id : null,
          task_basis: record.task_basis,
          native_extent: record.native_extent,
          payload: record.payload as Record<string, unknown>,
        }
      : null;
  } catch {
    return null;
  }
}

const sha256Text = (text: string) =>
  crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(text))
    .then(bytes =>
      [...new Uint8Array(bytes)]
        .map(b => b.toString(16).padStart(2, '0'))
        .join(''),
    );

/** Control's receipt for one candidate: fixed by what was checked, so a repeat is identical. */
export async function commandReceipt(
  task: {id: string},
  pin: ScopePin,
  basis: string,
  quality: ArtifactRef,
) {
  return `scope:${await sha256(
    canonicalJson({
      task_id: task.id,
      scope_id: pin.scope_id,
      generation: pin.generation,
      basis_digest: basis,
      quality: quality.sha256,
    }),
  )}`;
}

interface Staged {
  basis_digest: string;
  source_revision_id: string;
  withdrawn: number;
  quality_receipt: string | null;
  command_scope_receipt: string | null;
  native_scope: string;
  capabilities_json: string;
  coverage_json: string;
}

/** Why a staged generation is not the candidate this task checked and may publish. A correction
 *  changes the generation that is active, so that one must still have the basis it was made for. */
function stagedProblems(
  staged: Staged,
  inputs: InputRef[],
  candidateBasis: string | null,
  correction: CorrectionBatch | null,
): string[] {
  const problems: string[] = [];
  if (correction) {
    if (staged.basis_digest !== correction.expected_basis)
      problems.push(
        'the generation is not the one the correction was made for',
      );
    if (!staged.quality_receipt)
      problems.push('only a published generation can be corrected');
  } else if (staged.basis_digest !== candidateBasis)
    problems.push('the staged generation is not the checked candidate');
  if (
    !inputs.some(
      ref =>
        ref.kind === 'source_revision' && ref.id === staged.source_revision_id,
    )
  )
    problems.push(
      `the candidate belongs to ${staged.source_revision_id}, which the task does not name`,
    );
  if (staged.withdrawn)
    problems.push('the candidate belongs to a withdrawn source');
  return problems;
}

/** What is missing before the staged generation is even looked at. */
function receiptProblems(
  pin: ScopePin | undefined,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
): string[] {
  const problems: string[] = [];
  if (!pin) problems.push('the task pinned no scope generation');
  if (!quality) problems.push('no quality receipt');
  else if (
    !RECEIPT.test(quality.artifact_id) ||
    quality.artifact_id !== `receipt:${quality.sha256.slice(0, 32)}`
  )
    problems.push('the quality receipt reference is malformed');
  if (!candidateBasis) problems.push('the checked candidate basis is unknown');
  return problems;
}

/** A correction must be the one this task pinned: its scope, generation and basis before. */
function correctionProblems(
  pin: ScopePin | undefined,
  batch: CorrectionBatch,
): string[] {
  const problem = batchProblem(batch);
  if (problem) return [problem];
  const generation =
    batch.changes[0]?.previous?.generation ??
    batch.changes[0]?.replacement?.generation;
  return pin &&
    (batch.scope_id !== pin.scope_id ||
      generation !== pin.generation ||
      batch.expected_basis !== pin.expected_scope_basis)
    ? ['the correction is not the one the task pinned']
    : [];
}

/** The quality receipt is the stored operation record of this task and of exactly this candidate.
 *  Preparation's own quality work is not repeated: only the binding is checked. */
async function bindingProblems(
  objects: Env['objects'],
  task: ScopeTask,
  quality: ArtifactRef,
  pin: ScopePin,
  candidateBasis: string,
  correction: CorrectionBatch | null,
): Promise<string[]> {
  const record = await operationOf(objects, quality);
  if (!record) return ['the quality receipt record cannot be read'];
  const {payload} = record;
  const problems: string[] = [];
  if (record.task_id !== task.id)
    problems.push('the quality receipt belongs to another task');
  if (record.task_basis !== task.basis_digest)
    problems.push('the quality receipt is for another instructed basis');
  if (
    task.scope &&
    Object.entries(task.scope.extent).some(
      ([key, value]) =>
        canonicalJson(record.native_extent?.[key] ?? null) !==
        canonicalJson(value),
    )
  )
    problems.push('the quality receipt does not cover the instructed extent');
  if (payload.candidate_basis !== candidateBasis)
    problems.push('the quality receipt is for another candidate');
  if (
    typeof payload.generation === 'number' &&
    payload.generation !== pin.generation
  )
    problems.push('the quality receipt is for another generation');
  // Preparation's receipt names the exact batch it checked; the same rows must be applied.
  if (correction && payload.batch_digest !== (await batchDigest(correction)))
    problems.push('the quality receipt is for another correction');
  return problems;
}

/** What is wrong before the staged generation is even looked at. */
async function earlyProblems(
  objects: Env['objects'],
  task: ScopeTask,
  pin: ScopePin | undefined,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
  correction: CorrectionBatch | null,
): Promise<string[]> {
  const problems = receiptProblems(pin, quality, candidateBasis);
  if (correction) problems.push(...correctionProblems(pin, correction));
  if (!problems.length && pin && quality && candidateBasis)
    problems.push(
      ...(await bindingProblems(
        objects,
        task,
        quality,
        pin,
        candidateBasis,
        correction,
      )),
    );
  return problems;
}

const specOf = async (
  task: {id: string},
  pin: ScopePin,
  quality: ArtifactRef,
  basis: string,
): Promise<PublishSpec> => ({
  scope_id: pin.scope_id,
  generation: pin.generation,
  kind: 'publish',
  expected_basis: pin.expected_scope_basis,
  quality_receipt: quality.artifact_id,
  command_scope_receipt: await commandReceipt(task, pin, basis, quality),
});

const stagedOf = (db: Env['db'], pin: ScopePin) =>
  db
    .prepare(
      `SELECT g.basis_digest, c.source_revision_id, c.withdrawn, g.quality_receipt,
    g.command_scope_receipt, s.native_scope, g.capabilities_json, g.coverage_json FROM scope_generation g
    JOIN scope s ON s.id = g.scope_id JOIN source_component c ON c.id = g.component_id
    WHERE g.scope_id = ? AND g.generation = ?`,
    )
    .bind(pin.scope_id, pin.generation)
    .first<Staged>();

const reportOf = (
  taskId: string,
  pin: ScopePin | undefined,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
) => ({
  task_id: taskId,
  scope_id: pin?.scope_id ?? null,
  generation: pin?.generation ?? null,
  candidate_basis: candidateBasis,
  quality_receipt: quality,
});

interface ScopeTask {
  id: string;
  inputs: InputRef[];
  basis_digest: string;
  scope: Scope;
}

async function scopeContentProblems(
  db: Env['db'],
  task: ScopeTask,
  pin: ScopePin,
  staged: Staged,
) {
  const problems: string[] = [];
  const extent = task.scope.extent.book ?? task.scope.extent.component;
  if (typeof extent === 'string' && extent !== staged.native_scope)
    problems.push('the candidate belongs to another native extent');
  const caps = JSON.parse(staged.capabilities_json) as string[];
  if (
    canonicalJson([...caps].sort()) !==
    canonicalJson([...task.scope.capabilities].sort())
  )
    problems.push(
      'the candidate capabilities differ from the instructed capabilities',
    );
  const rows = await db
    .prepare(
      `SELECT DISTINCT c.source_revision_id FROM scope_reference r
    JOIN source_component c ON c.id = r.component_id WHERE r.scope_id = ? AND r.generation = ?`,
    )
    .bind(pin.scope_id, pin.generation)
    .all<{source_revision_id: string}>();
  if (rows.results.some(row => !namedSource(task, row.source_revision_id)))
    problems.push(
      'the candidate contains a source revision outside the instructed scope',
    );
  if (!(await indexDependenciesMatch(db, task, staged)))
    problems.push(
      'the candidate has an unadmitted or uninstructed index dependency',
    );
  return problems;
}

const namedSource = (task: ScopeTask, revision: string) =>
  task.inputs.some(
    ref => ref.kind === 'source_revision' && ref.id === revision,
  );

async function indexDependenciesMatch(
  db: Env['db'],
  task: ScopeTask,
  staged: Staged,
) {
  const coverage = JSON.parse(staged.coverage_json) as {
    exact_keys?: {component_ids?: string[]}[];
  };
  const components = [
    ...new Set(
      (coverage.exact_keys ?? []).flatMap(space => space.component_ids ?? []),
    ),
  ];
  if (!components.length) return true;
  const eligible = await db
    .prepare(
      'SELECT id, source_revision_id FROM eligible_component WHERE id IN (SELECT value FROM json_each(?))',
    )
    .bind(JSON.stringify(components))
    .all<{id: string; source_revision_id: string}>();
  return (
    eligible.results.length === components.length &&
    eligible.results.every(row => namedSource(task, row.source_revision_id))
  );
}

export async function scopeCheck(
  {db, records}: Pick<Env, 'db' | 'records'>,
  task: ScopeTask,
  pin: ScopePin | undefined,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
  correction: CorrectionBatch | null = null,
): Promise<ScopeCheck> {
  const problems = await earlyProblems(
    records,
    task,
    pin,
    quality,
    candidateBasis,
    correction,
  );
  const staged = pin ? await stagedOf(db, pin) : null;
  if (pin && !staged) problems.push('the staged generation does not exist');
  if (pin && staged) {
    problems.push(
      ...stagedProblems(staged, task.inputs, candidateBasis, correction),
    );
    problems.push(...(await scopeContentProblems(db, task, pin, staged)));
  }
  const specs =
    !problems.length && pin && quality && candidateBasis
      ? [await specOf(task, pin, quality, candidateBasis)]
      : [];
  return {
    problems,
    specs,
    report: reportOf(task.id, pin, quality, candidateBasis),
  };
}
