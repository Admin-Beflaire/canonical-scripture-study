import type {Env} from './attempt.ts';
import type {ArtifactRef} from './contracts.ts';
import {batchDigest, correctScope, type CorrectionBatch} from './correction.ts';
import {stalePackages, type StalePackage} from './dependents.ts';
import {publishScopes, type PublishSpec} from './publication.ts';
import {recover} from './recovery.ts';
import {correctionKey, readRecord, saveRecord} from './records.ts';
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

/** The packages that withhold entries of the changed scopes, as the outcome reports them: at most
 *  one bounded page per scope, and `stale_packages_more` when a page was full. Control does not
 *  rewrite packages; this is a truthful list, not a promise that it is complete. */
async function withheldReport(env: Env, scopes: string[]) {
  const seen = new Map<string, StalePackage>();
  let more = false;
  for (const id of new Set(scopes)) {
    const found = await stalePackages(env.db, id);
    more ||= found.more;
    for (const item of found.packages)
      seen.set(`${item.scope_id}/${item.generation}`, item);
  }
  return {
    ...(seen.size ? {stale_packages: [...seen.values()]} : {}),
    ...(more ? {stale_packages_more: true} : {}),
  };
}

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
  const withheld = done
    ? await withheldReport(
        env,
        specs.map(spec => spec.scope_id),
      )
    : {};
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
      ...withheld,
    };
    if (report) outcome.restore_report = report;
    if (problem) addLimitation(outcome, problem);
  }).then(progress =>
    problem ? {...progress, limitation: problem} : progress,
  );
}

/** Control's checks of a finished build, for a generation or a correction alike: the scope check
 *  and, if the task lists select, the guarded publication. Without select the checked candidate
 *  waits for a later select task. */
export async function checkAndPublish(
  env: Env,
  row: TaskRow,
  quality: ArtifactRef | null,
  candidateBasis: string | null,
  correction: CorrectionBatch | null,
): Promise<Progress> {
  const scope = scopeOf(row);
  const outcome = JSON.parse(row.outcome_json) as Outcome;
  const checked = await scopeCheck(
    env,
    {id: row.id, inputs: scope.inputs, basis_digest: row.basis_digest, scope},
    outcome.scope_pin,
    quality,
    candidateBasis,
    correction,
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
  const receipts = {
    quality_ref: quality!.artifact_id,
    scope_ref: spec.command_scope_receipt,
  };
  if (has(scope, 'select')) {
    await setOutcome(env.db, row, next => {
      next.checks = {quality: 'passed', scope: 'passed'};
      next.scope_report = checked.report;
    });
    const fresh = (await env.db
      .prepare('SELECT * FROM control_task WHERE id = ?')
      .bind(row.id)
      .first<TaskRow>())!;
    return correction
      ? applyCorrection(env, fresh, correction, receipts)
      : publishTask(env, fresh, [spec]);
  }
  const digest = correction ? await batchDigest(correction) : null;
  if (correction)
    await saveRecord(env.records, correctionKey(digest!), correction);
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
        expected_scope_basis: pin.expected_scope_basis,
        ...(digest ? {correction: digest} : {}),
      };
    },
    receipts,
  );
}

/** Apply a checked correction to the active generation in one guarded transaction. */
async function applyCorrection(
  env: Env,
  row: TaskRow,
  batch: CorrectionBatch,
  receipts: {quality_ref: string; scope_ref: string},
): Promise<Progress> {
  const result = await correctScope(env, taskOf(row), batch, receipts);
  const ok = result.state === 'committed';
  const withheld = ok ? await withheldReport(env, [result.scope_id]) : {};
  return finishTask(
    env.db,
    row,
    ok ? 'completed' : 'blocked',
    next => {
      next.checks = {quality: 'passed', scope: ok ? 'passed' : 'failed'};
      next.publication = {
        scopes: [
          {
            scope_id: result.scope_id,
            state: result.state,
            ...(result.reason ? {reason: result.reason} : {}),
          },
        ],
        ...withheld,
      };
      if (!ok)
        addLimitation(
          next,
          `${result.scope_id}: ${result.state}${result.reason ? ` (${result.reason})` : ''}`,
        );
    },
    receipts,
  );
}

/** Make a finished build's checked candidate current: checked again against the basis it was
 *  pinned to, so a change made in between is found and the candidate is not applied over it. */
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
  const batch = candidate.correction
    ? await readRecord<CorrectionBatch>(
        env.records,
        correctionKey(candidate.correction),
      )
    : null;
  if (candidate.correction && !batch)
    return blocked(env, row, 'the checked correction is not stored');
  const checked = await scopeCheck(
    env,
    {
      id: built.id,
      inputs: scopeOf(built).inputs,
      basis_digest: built.basis_digest,
      scope: scopeOf(built),
    },
    {
      scope_id: candidate.scope_id,
      generation: candidate.generation,
      expected_scope_basis: candidate.expected_scope_basis,
    },
    candidate.quality,
    candidate.candidate_basis,
    batch,
  );
  if (checked.problems.length) return blocked(env, row, checked.problems[0]);
  return batch
    ? applyCorrection(env, row, batch, {
        quality_ref: candidate.quality.artifact_id,
        scope_ref: checked.specs[0].command_scope_receipt,
      })
    : publishTask(env, row, checked.specs, checked.report);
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

/** The owner's exclusion decision of one revision: the one naming it, else a general one. */
const exclusionFor = (scope: Scope, revision: string) =>
  scope.decision_refs.find(
    ref => ref.kind === 'exclusion' && ref.ref && ref.subject === revision,
  ) ??
  scope.decision_refs.find(
    ref => ref.kind === 'exclusion' && ref.ref && !ref.subject,
  );

/** Withdraw the named source revisions on the owner's exclusion decision. */
async function removeSources(env: Env, row: TaskRow): Promise<Progress> {
  const scope = scopeOf(row);
  const results: Array<{
    source_revision: string;
    state: string;
    reason?: string;
  }> = [];
  for (const input of scope.inputs) {
    const decision = exclusionFor(scope, input.id);
    results.push({
      source_revision: input.id,
      ...(decision
        ? await withdraw(env, taskOf(row), input.id, decision.ref)
        : {
            state: 'blocked',
            reason: 'no exclusion decision names this revision',
          }),
    });
  }
  const problem = results.find(item => item.state !== 'withdrawn');
  const withheld = await withheldReport(
    env,
    (
      await Promise.all(
        results
          .filter(item => item.state === 'withdrawn')
          .map(item =>
            env.db
              .prepare(
                `SELECT DISTINCT s.id FROM scope s JOIN source_component c ON c.source_id = s.source_id
            WHERE c.source_revision_id = ?`,
              )
              .bind(item.source_revision)
              .all<{id: string}>(),
          ),
      )
    ).flatMap(found => found.results.map(item => item.id)),
  );
  return finishTask(env.db, row, problem ? 'blocked' : 'completed', outcome => {
    outcome.removal_report = {withdrawn: results, ...withheld};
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
