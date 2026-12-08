import type {Env} from './attempt.ts';
import type {ArtifactRef} from './contracts.ts';
import {correctScope, type CorrectionBatch} from './correction.ts';
import {stalePackages, type StalePackage} from './dependents.ts';
import {publishScopes, type PublishSpec} from './publication.ts';
import {recover} from './recovery.ts';
import {scopeCheck, type ScopePin} from './scope-check.ts';
import {
  finishTask,
  setOutcome,
  addLimitation,
  stop,
  type Progress,
} from './task-store.ts';
import {
  has,
  restoreTargets,
  type Outcome,
  type Scope,
  type TaskRow,
} from './tasks.ts';
import {withdraw} from './withdrawal.ts';

/** The select step and the stand-alone steps (Maintenance Control To-Be §4): Control's scope
 *  check, then guarded publication of exactly the scopes the task named. Nothing is published
 *  unless every check passed, and every scope is its own atomic attempt. */

const taskOf = (row: TaskRow) => ({id: row.id, revision: row.revision});
const scopeOf = (row: TaskRow) => JSON.parse(row.scope_json) as Scope;

const blocked = (env: Env, row: TaskRow, problem: string): Promise<Progress> =>
  setOutcome(
    env.db,
    row,
    outcome => addLimitation(outcome, problem),
    'blocked',
  ).then(() => stop('blocked', problem));

/** Publish the specs under this task, then list the packages that now withhold entries of the
 *  changed sources. The task completes only if every scope committed. */
export async function publishTask(
  env: Env,
  row: TaskRow,
  specs: PublishSpec[],
  report?: Record<string, unknown>,
): Promise<Progress> {
  const outcomes = await publishScopes(env, taskOf(row), specs);
  const done =
    outcomes.length === specs.length &&
    outcomes.every(item => item.state === 'committed');
  const stale: StalePackage[] = [];
  for (const spec of done ? specs : [])
    stale.push(...(await stalePackages(env.db, spec.scope_id)).packages);
  const failed = outcomes.find(item => item.state !== 'committed');
  const problem = failed
    ? `${failed.scope_id}: ${failed.state}${failed.reason ? ` (${failed.reason})` : ''}${
        failed.state === 'unresolved' ? '; run a validate_restore task' : ''
      }`
    : specs.length > outcomes.length
      ? 'publication stopped before every scope was decided'
      : null;
  return finishTask(env.db, row, problem ? 'blocked' : 'completed', outcome => {
    outcome.publication = {
      scopes: outcomes.map(({scope_id, state, reason}) => ({
        scope_id,
        state,
        ...(reason ? {reason} : {}),
      })),
      ...(stale.length ? {stale_packages: stale} : {}),
    };
    if (report) outcome.restore_report = report;
    if (problem) addLimitation(outcome, problem);
  }).then(progress =>
    problem ? {...progress, limitation: problem} : progress,
  );
}

/** Control's checks of a finished build: the scope check and, if the task lists select, the
 *  guarded publication. Without select the checked candidate waits for a later select task. */
export async function checkAndPublish(
  env: Env,
  row: TaskRow,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
  correction: CorrectionBatch | null,
): Promise<Progress> {
  const scope = scopeOf(row);
  const outcome = JSON.parse(row.outcome_json) as Outcome;
  if (correction) return applyCorrection(env, row, quality, correction);
  const checked = await scopeCheck(
    env.db,
    {id: row.id, inputs: scope.inputs},
    outcome.scope_pin,
    quality,
    candidateBasis,
  );
  if (checked.problems.length) {
    await setOutcome(
      env.db,
      row,
      next => {
        next.checks = {
          quality: quality ? 'passed' : undefined,
          scope: 'failed',
        };
        next.scope_report = {...checked.report, problems: checked.problems};
        for (const problem of checked.problems) addLimitation(next, problem);
      },
      'blocked',
    );
    return stop('blocked', checked.problems[0]);
  }
  const [spec] = checked.specs;
  const pin = outcome.scope_pin as ScopePin;
  if (has(scope, 'select')) {
    await setOutcome(env.db, row, next => {
      next.checks = {quality: 'passed', scope: 'passed'};
      next.scope_report = checked.report;
    });
    return publishTask(
      env,
      (await env.db
        .prepare('SELECT * FROM control_task WHERE id = ?')
        .bind(row.id)
        .first<TaskRow>())!,
      [spec],
    );
  }
  return finishTask(
    env.db,
    row,
    'checked',
    next => {
      next.checks = {quality: 'passed', scope: 'passed'};
      next.scope_report = checked.report;
      next.candidate = {
        scope_id: pin.scope_id,
        generation: pin.generation,
        candidate_basis: candidateBasis!,
        quality: quality!,
      };
    },
    {quality_ref: quality!.artifact_id, scope_ref: spec.command_scope_receipt},
  );
}

/** A correction is verified like a candidate, then applied to the active generation in one guarded
 *  transaction; without select it is checked only. */
async function applyCorrection(
  env: Env,
  row: TaskRow,
  quality: ArtifactRef | null,
  batch: CorrectionBatch,
): Promise<Progress> {
  if (!quality) return blocked(env, row, 'no quality receipt');
  if (!has(scopeOf(row), 'select'))
    return finishTask(
      env.db,
      row,
      'checked',
      next => {
        next.checks = {quality: 'passed', scope: 'passed'};
      },
      {
        quality_ref: quality.artifact_id,
        scope_ref: `scope:${batch.resulting_basis.slice(0, 32)}`,
      },
    );
  const result = await correctScope(env, taskOf(row), batch);
  const ok = result.state === 'committed';
  return finishTask(env.db, row, ok ? 'completed' : 'blocked', next => {
    next.checks = {quality: 'passed', scope: ok ? 'passed' : 'failed'};
    next.publication = {
      scopes: [
        {
          scope_id: result.scope_id,
          state: result.state,
          ...(result.reason ? {reason: result.reason} : {}),
        },
      ],
    };
    if (!ok)
      addLimitation(
        next,
        `${result.scope_id}: ${result.state}${result.reason ? ` (${result.reason})` : ''}`,
      );
  });
}

/** Make a finished build's checked candidate current. */
export async function selectCandidate(
  env: Env,
  row: TaskRow,
): Promise<Progress> {
  const wanted = scopeOf(row).constraints.candidate;
  const built = await env.db
    .prepare('SELECT * FROM control_task WHERE id = ?')
    .bind(wanted)
    .first<TaskRow>();
  const candidate =
    built && (JSON.parse(built.outcome_json) as Outcome).candidate;
  if (!built || built.state !== 'checked' || !candidate)
    return blocked(env, row, 'the named build is not a checked candidate');
  const checked = await scopeCheck(
    env.db,
    {id: built.id, inputs: scopeOf(built).inputs},
    {
      scope_id: candidate.scope_id,
      generation: candidate.generation,
      expected_scope_basis: null,
    },
    candidate.quality,
    candidate.candidate_basis,
  );
  if (checked.problems.length) return blocked(env, row, checked.problems[0]);
  return publishTask(env, row, checked.specs, checked.report);
}

/** The retained generations a restore names, with the receipts they were published with. */
async function restoreSpecs(
  env: Env,
  row: TaskRow,
): Promise<PublishSpec[] | string> {
  const specs: PublishSpec[] = [];
  for (const target of restoreTargets(scopeOf(row)) ?? []) {
    const found = await env.db
      .prepare(
        `SELECT quality_receipt, command_scope_receipt FROM scope_generation
      WHERE scope_id = ? AND generation = ?`,
      )
      .bind(target.scope_id, target.generation)
      .first<{
        quality_receipt: string | null;
        command_scope_receipt: string | null;
      }>();
    if (!found?.quality_receipt || !found.command_scope_receipt)
      return `${target.scope_id} generation ${target.generation} was never published`;
    specs.push({
      scope_id: target.scope_id,
      generation: target.generation,
      kind: 'restore',
      quality_receipt: found.quality_receipt,
      command_scope_receipt: found.command_scope_receipt,
    });
  }
  return specs;
}

/** Withdraw the named source revisions on the owner's exclusion decision. */
async function removeSources(env: Env, row: TaskRow): Promise<Progress> {
  const scope = scopeOf(row);
  const decision = scope.decision_refs.find(ref => ref.kind === 'exclusion')!;
  const results: Array<{
    source_revision: string;
    state: string;
    reason?: string;
  }> = [];
  for (const input of scope.inputs)
    results.push({
      source_revision: input.id,
      ...(await withdraw(env, taskOf(row), input.id, decision.ref)),
    });
  const problem = results.find(item => item.state !== 'withdrawn');
  return finishTask(env.db, row, problem ? 'blocked' : 'completed', outcome => {
    outcome.removal_report = {withdrawn: results};
    if (problem)
      addLimitation(
        outcome,
        `${problem.source_revision}: ${problem.reason ?? 'not withdrawn'}`,
      );
  });
}

/** A build carries the owner's decision to lift an exclusion of a source revision it uses: the
 *  durable record is written, then the revision becomes eligible again. Blocks on failure. */
export async function liftExclusions(
  env: Env,
  row: TaskRow,
): Promise<string | null> {
  const scope = scopeOf(row);
  for (const decision of scope.decision_refs)
    if (decision.kind === 'exclusion' && decision.subject && decision.ref) {
      const done = await withdraw(
        env,
        taskOf(row),
        decision.subject,
        decision.ref,
        false,
      );
      if (done.state === 'blocked')
        return `${decision.subject}: ${done.reason ?? 'the exclusion was not lifted'}`;
    }
  return null;
}

/** The stand-alone steps: remove, restore_scope and validate_restore. */
export async function directStep(env: Env, row: TaskRow): Promise<Progress> {
  const scope = scopeOf(row);
  if (has(scope, 'remove')) return removeSources(env, row);
  if (has(scope, 'restore_scope')) {
    const specs = await restoreSpecs(env, row);
    if (typeof specs === 'string') return blocked(env, row, specs);
    return publishTask(env, row, specs, {
      restored: specs.map(({scope_id, generation}) => ({scope_id, generation})),
    });
  }
  const recovered = await recover(env, taskOf(row));
  return finishTask(env.db, row, 'completed', outcome => {
    outcome.restore_report = {...recovered};
    if (recovered.withheld.length)
      addLimitation(
        outcome,
        `withheld until repaired: ${recovered.withheld.join(', ')}`,
      );
  });
}
