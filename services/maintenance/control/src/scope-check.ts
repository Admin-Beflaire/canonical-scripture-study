import type {ArtifactRef, InputRef} from './contracts.ts';
import {batchProblem, type CorrectionBatch} from './correction.ts';
import {canonicalJson, sha256, type D1Database} from './d1.ts';
import type {PublishSpec} from './publication.ts';
import type {ObjectStore} from './store.ts';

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
): Promise<{operation: string; payload: Record<string, unknown>} | null> {
  const text = await objects?.read(
    `prepared/receipts/${ref.sha256}.json`,
    ref.byte_count,
  );
  if (!text || (await sha256Text(text)) !== ref.sha256) return null;
  try {
    const record = JSON.parse(text) as {
      format?: unknown;
      operation?: unknown;
      payload?: unknown;
    };
    return record.format === 'direct-operation/1' &&
      typeof record.operation === 'string' &&
      record.payload &&
      typeof record.payload === 'object'
      ? {
          operation: record.operation,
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

export async function scopeCheck(
  db: D1Database,
  task: {id: string; inputs: InputRef[]},
  pin: ScopePin | undefined,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
  correction: CorrectionBatch | null = null,
): Promise<ScopeCheck> {
  const problems = receiptProblems(pin, quality, candidateBasis);
  if (correction) problems.push(...correctionProblems(pin, correction));
  const staged = pin
    ? await db
        .prepare(
          `SELECT g.basis_digest, c.source_revision_id, c.withdrawn, g.quality_receipt,
      g.command_scope_receipt FROM scope_generation g
      JOIN source_component c ON c.id = g.component_id
      WHERE g.scope_id = ? AND g.generation = ?`,
        )
        .bind(pin.scope_id, pin.generation)
        .first<Staged>()
    : null;
  if (pin && !staged) problems.push('the staged generation does not exist');
  if (staged)
    problems.push(
      ...stagedProblems(staged, task.inputs, candidateBasis, correction),
    );
  const ok = !problems.length && pin && quality && candidateBasis;
  const specs: PublishSpec[] = ok
    ? [
        {
          scope_id: pin.scope_id,
          generation: pin.generation,
          kind: 'publish',
          expected_basis: pin.expected_scope_basis,
          quality_receipt: quality.artifact_id,
          command_scope_receipt: await commandReceipt(
            task,
            pin,
            candidateBasis,
            quality,
          ),
        },
      ]
    : [];
  return {
    problems,
    specs,
    report: {
      task_id: task.id,
      scope_id: pin?.scope_id ?? null,
      generation: pin?.generation ?? null,
      candidate_basis: candidateBasis,
      quality_receipt: quality,
    },
  };
}
