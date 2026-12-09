import {reportError} from '../../../../packages/shared/src/error-record.ts';
import {canonicalJson, sha256, type D1Database} from './d1.ts';
import {
  type ArtifactRef,
  type JobResult,
  type Recipe,
  type RecipeUnit,
} from './contracts.ts';
import {fetchesOnly, recipeInputs, sameInput} from './recipe-inputs.ts';
import {dispatchUnit, type DispatchResult, type UnitPlan} from './dispatch.ts';
import {GitHubError, runTitle, type GitHubActions} from './github.ts';
import {loadRecipe} from './recipe-load.ts';
import {originalState, readOriginal} from './originals.ts';
import {retainedPins} from './retained-pins.ts';
import {correctionDependencies} from './correction-inputs.ts';
import type {Env} from './attempt.ts';
import type {CorrectionBatch} from './correction.ts';
import type {ObjectStore} from './store.ts';
import {
  checkAndPublish,
  directStep,
  liftExclusions,
  selectCandidate,
} from './publish-step.ts';
import {operationOf, type ScopePin} from './scope-check.ts';
import {
  addLimitation,
  readTask as task,
  setOutcome,
  stop,
  type Progress,
} from './task-store.ts';
import {
  ALONE_STEPS,
  has,
  type Outcome,
  type Scope,
  type TaskRow,
} from './tasks.ts';

/** Task progression without an open chat (Maintenance Control To-Be §2–3, MC-02).
 *  The recipe's units are Data Preparation's partition; Control only reads them, dispatches
 *  ready units and reconciles interrupted ones. When every unit has succeeded, the scope check
 *  and guarded publication follow (publish-step.ts, MC-03). */
export const MAX_ATTEMPTS = 3;
const ACTIVE = new Set(['intended', 'dispatched', 'running']);
const RETRYABLE = new Set(['failed', 'cancelled']);

interface JobView {
  unit_id: string;
  attempt: number;
  task_revision: number;
  kind: string;
  state: string;
  run_id: string | null;
  result_json: string | null;
  input_basis?: string;
}
/** Move a task on. Object cleanup runs independently on its schedule. */
export async function advance(
  env: Env,
  github: GitHubActions | null,
  taskId: string,
): Promise<Progress> {
  const row = await task(env.db, taskId);
  if (!row) return stop('unknown');
  if (!['queued', 'running', 'checked'].includes(row.state))
    return stop(row.state);
  return advanceTask(env, github, row);
}

/** Block the task with a reason; the current data stays unchanged. */
async function blockWith(
  db: D1Database,
  taskId: string,
  problem: string,
  dispatched: string[] = [],
): Promise<Progress> {
  await setOutcome(
    db,
    (await task(db, taskId))!,
    outcome => addLimitation(outcome, problem),
    'blocked',
  );
  return stop('blocked', problem, dispatched);
}

/** One task, one request: the steps it lists run in order, each only if the task names it. */
async function advanceTask(
  env: Env,
  github: GitHubActions | null,
  row: TaskRow,
): Promise<Progress> {
  const {db} = env;
  const taskId = row.id;
  const scope = JSON.parse(row.scope_json) as Scope;
  if (!Array.isArray(scope.steps))
    return blockWith(
      db,
      taskId,
      'This task was requested before tasks listed their steps; request it again.',
    );
  if (ALONE_STEPS.some(step => has(scope, step))) {
    // Removal, scope restore and restore validation prepare nothing: they go straight to the guarded step.
    return directStep(env, row);
  }
  if (!has(scope, 'fetch') && !has(scope, 'analyse') && !has(scope, 'build'))
    // Make a finished build's checked candidate current; no work is dispatched.
    return selectCandidate(env, row);
  if (!github) {
    await setOutcome(db, row, outcome =>
      addLimitation(
        outcome,
        'Preparation dispatch is not configured for Control.',
      ),
    );
    return stop(row.state, 'dispatch_not_configured');
  }
  return runRecipes({env, db, github, taskId, scope, objects: env.records});
}

interface Run {
  env: Env;
  db: D1Database;
  github: GitHubActions;
  taskId: string;
  scope: Scope;
  objects: ObjectStore | null;
}
type Which = 'fetch' | 'build';
const PIN: Record<Which, 'fetch_recipe_revision' | 'recipe_revision'> = {
  fetch: 'fetch_recipe_revision',
  build: 'recipe_revision',
};

/** The steps the task lists, in order: fetch, analyse, build, select. Each runs only when listed;
 *  a step that has more steps after it hands on to the next one instead of completing the task. */
async function runRecipes(run: Run): Promise<Progress> {
  const fetched = has(run.scope, 'fetch') ? await fetchStep(run) : null;
  if (fetched) return fetched;
  if (has(run.scope, 'analyse')) {
    const analysed = await analyseStep(run);
    if (analysed) return analysed;
  }
  if (has(run.scope, 'build')) return buildStep(run);
  return selectCandidate(run.env, (await task(run.db, run.taskId))!);
}

/** The reviewed recipe for one step, pinned to the revision this task started with. */
async function pinnedRecipe(
  run: Run,
  which: Which,
): Promise<{recipe: Recipe} | {done: Progress}> {
  const {db, github, taskId, scope} = run;
  const row = (await task(db, taskId))!;
  let loaded: Awaited<ReturnType<typeof loadRecipe>>;
  try {
    loaded = await loadRecipe(
      github,
      scope.constraints[which === 'fetch' ? 'fetch_recipe' : 'recipe'],
    );
  } catch (error) {
    // A temporary GitHub failure postpones progression; it never blocks the task.
    if (!(error instanceof GitHubError)) throw error;
    reportError(error, {
      tool: 'control',
      stage: 'load_recipe',
      code: 'github_unavailable',
      outcome: 'uncertain',
      ids: {task: taskId},
    });
    return {done: stop(row.state, 'github_unavailable')};
  }
  const {recipe, problem: invalid} = loaded;
  const pinned = (JSON.parse(row.outcome_json) as Outcome)[PIN[which]];
  const changed =
    recipe && pinned && pinned !== recipe.revision
      ? `recipe changed from ${pinned} to ${recipe.revision}; start a new task for the changed recipe`
      : undefined;
  const problem =
    invalid ?? (recipe ? recipeFit(scope, recipe, which) : undefined);
  if (problem || changed)
    return {done: await blockWith(db, taskId, (problem ?? changed)!)};
  if (!pinned)
    await setOutcome(db, row, outcome => {
      outcome[PIN[which]] = recipe!.revision;
    });
  // Work only under the pin that is actually saved: a concurrent first advance may have
  // pinned a different recipe revision.
  const now = (await task(db, taskId))!;
  return (JSON.parse(now.outcome_json) as Outcome)[PIN[which]] ===
    recipe!.revision
    ? {recipe: recipe!}
    : {done: stop(now.state)};
}

/** Results of the units that have succeeded, by unit. */
async function succeededUnits(db: D1Database, taskId: string) {
  const rows = (
    await db
      .prepare(
        `SELECT unit_id, result_json FROM control_job WHERE task_id = ? AND state = 'succeeded' AND result_json IS NOT NULL ORDER BY unit_id, attempt`,
      )
      .bind(taskId)
      .all<{unit_id: string; result_json: string}>()
  ).results;
  const done = new Map<string, JobResult>();
  for (const job of rows)
    if (!done.has(job.unit_id))
      done.set(job.unit_id, JSON.parse(job.result_json) as JobResult);
  return done;
}

const pinnedTo = (recipe: Recipe, which: Which) => (current: TaskRow) =>
  (JSON.parse(current.outcome_json) as Outcome)[PIN[which]] === recipe.revision;

/** What one unit needs next: nothing yet (done, running or waiting for others), a block, or a dispatch. */
function unitStatus(
  unit: RecipeUnit,
  attempts: JobView[],
  succeeded: Map<string, JobResult>,
  resumeRevision = 0,
): 'wait' | 'exhausted' | 'dispatch' {
  const latest = attempts[attempts.length - 1];
  if (succeeded.has(unit.unit_id) || (latest && ACTIVE.has(latest.state)))
    return 'wait';
  if (
    latest &&
    ((latest.task_revision >= resumeRevision && inputProblem(latest)) ||
      (RETRYABLE.has(latest.state) &&
        attempts.filter(value => value.task_revision >= resumeRevision)
          .length >= MAX_ATTEMPTS))
  )
    return 'exhausted';
  return unit.depends_on.every(dependency => succeeded.has(dependency))
    ? 'dispatch'
    : 'wait';
}

/** Start one ready unit. `halt` ends this pass; a `problem` blocks the task. */
async function startUnit(
  run: Run,
  recipe: Recipe,
  which: Which,
  unit: RecipeUnit,
  succeeded: Map<string, JobResult>,
): Promise<{dispatched?: string; halt?: boolean; problem?: string}> {
  const {db, github, taskId} = run;
  const plan = await unitPlan(run, recipe, unit, succeeded);
  if ('problem' in plan) return {problem: plan.problem};
  const row = (await task(db, taskId))!;
  if (
    !['queued', 'running'].includes(row.state) ||
    !pinnedTo(recipe, which)(row)
  )
    return {halt: true};
  const result: DispatchResult = await dispatchUnit(
    db,
    github,
    taskId,
    row.revision,
    plan,
  );
  // The task stopped while the run was starting: it has no job record, so stop it now. If that
  // fails, the runner still refuses at its first Control check because no dispatch is recorded.
  if (result.status === 'orphaned') await github.cancel(result.run_id);
  return {
    ...(result.status === 'dispatched' ? {dispatched: unit.unit_id} : {}),
    halt: ['uncertain', 'not_dispatchable', 'orphaned'].includes(result.status),
  };
}

/** Dispatch every unit of one recipe whose dependencies have succeeded; safe to repeat. Returns
 *  the units' results once all have succeeded, otherwise where the task stands. */
async function runUnits(
  run: Run,
  recipe: Recipe,
  which: Which,
): Promise<{succeeded: Map<string, JobResult>} | {done: Progress}> {
  const {db, taskId} = run;
  const jobs = (
    await db
      .prepare(
        'SELECT unit_id, attempt, task_revision, kind, state, run_id, result_json FROM control_job WHERE task_id = ? ORDER BY unit_id, attempt',
      )
      .bind(taskId)
      .all<JobView>()
  ).results;
  const succeeded = await succeededUnits(db, taskId);
  const dispatched: string[] = [];
  const resume = (JSON.parse((await task(db, taskId))!.outcome_json) as Outcome)
    .resume_revision;
  for (const unit of recipe.units!) {
    const attempts = jobs.filter(job => job.unit_id === unit.unit_id);
    const status = unitStatus(unit, attempts, succeeded, resume);
    if (status === 'wait') continue;
    if (status === 'exhausted')
      return {
        done: await blockWith(
          db,
          taskId,
          exhausted(unit, attempts[attempts.length - 1]),
          dispatched,
        ),
      };
    const started = await startUnit(run, recipe, which, unit, succeeded);
    if (started.problem)
      return {done: await blockWith(db, taskId, started.problem, dispatched)};
    if (started.dispatched) dispatched.push(started.dispatched);
    if (started.halt) break;
  }
  const row = (await task(db, taskId))!;
  const ready =
    recipe.units!.every(unit => succeeded.has(unit.unit_id)) &&
    ['queued', 'running', 'checked'].includes(row.state) &&
    pinnedTo(recipe, which)(row);
  return ready ? {succeeded} : {done: stop(row.state, undefined, dispatched)};
}

/** Problems a retry cannot fix, such as a missing input or a refused original. */
function inputProblem(job: JobView): string | null {
  if (!job.result_json) return null;
  let found: {code: string; message: string} | undefined;
  try {
    found = (JSON.parse(job.result_json) as JobResult).diagnostics.find(
      diagnostic =>
        ['input_not_registered', 'analysis_refused'].includes(diagnostic.code),
    );
    if (!found) return null;
    const {message} = JSON.parse(found.message) as {message?: unknown};
    return typeof message === 'string' ? message : found.code;
  } catch {
    return found?.code ?? null;
  }
}

const exhausted = (unit: RecipeUnit, latest: JobView) => {
  const input = inputProblem(latest);
  if (input && unit.kind === 'analyse')
    return `unit ${unit.unit_id} cannot run: ${input}`;
  if (input)
    return `unit ${unit.unit_id} cannot run: ${input}. Ask get_recipe for the recipe's exact input IDs, then request the task again under a new request_key with supersedes set to this task`;
  const codes = latest.result_json
    ? (JSON.parse(latest.result_json) as JobResult).diagnostics
        .map(d => d.code)
        .join(', ')
    : 'no result';
  return `unit ${unit.unit_id} did not succeed in ${MAX_ATTEMPTS} attempts (${codes || 'no diagnostics'})`;
};

/** Fetch step: keep the original. Alone it ends the task; before a build it only prepares the way,
 *  and the result is null once the original is kept. */
async function fetchStep(run: Run): Promise<Progress | null> {
  const {db, taskId, scope} = run;
  const pinned = await pinnedRecipe(run, 'fetch');
  if ('done' in pinned) return pinned.done;
  const ran = await runUnits(run, pinned.recipe, 'fetch');
  if ('done' in ran) return ran.done;
  if (!(await acquisitionRecorded(run, pinned.recipe)))
    return blockWith(
      db,
      taskId,
      'The acquired original and its admission were not recorded.',
    ).then(blocked => ({...blocked, limitation: 'acquisition_not_recorded'}));
  if (has(scope, 'build') || has(scope, 'analyse')) return null;
  const row = (await task(db, taskId))!;
  if (has(scope, 'select')) {
    // The fetch is done; record it before the select step follows.
    await setOutcome(db, row, outcome => {
      outcome.completed_extent = scope.extent;
      outcome.remaining_extent = {};
    });
    return null;
  }
  return completeOriginalTask(run, row);
}

async function analyseStep(run: Run): Promise<Progress | null> {
  const {db, github, objects, taskId, scope} = run;
  const pinned = await pinnedRecipe(run, 'fetch');
  if ('done' in pinned) return pinned.done;
  const original = await readOriginal(github, pinned.recipe);
  const state = original ? await originalState(db, objects, original) : null;
  if (!state?.kept || !state.recorded || state.asks)
    return blockWith(
      db,
      taskId,
      state?.asks ??
        'Analysis needs a kept original with its recorded admission.',
    );
  const recipe: Recipe = {
    ...pinned.recipe,
    units: [
      {
        unit_id: 'analyse',
        kind: 'analyse',
        native_extent: pinned.recipe.native_extent!,
        depends_on: [],
      },
    ],
  };
  const ran = await runUnits(run, recipe, 'fetch');
  if ('done' in ran) return ran.done;
  const report = ran.succeeded.get('analyse')?.analysis_report_ref;
  if (!report) return blockWith(db, taskId, 'Analysis returned no report.');
  const row = (await task(db, taskId))!;
  if (has(scope, 'build')) {
    if (!(JSON.parse(row.outcome_json) as Outcome).analysis_report_ref)
      await setOutcome(db, row, outcome => {
        outcome.analysis_report_ref = report;
      });
    return null;
  }
  return completeOriginalTask(run, row, report);
}

/** A task that only obtains or inspects an original has no release candidate. */
async function completeOriginalTask(
  {db, taskId, scope}: Run,
  row: TaskRow,
  report?: ArtifactRef,
): Promise<Progress> {
  const outcome = JSON.parse(row.outcome_json) as Outcome;
  outcome.completed_extent = scope.extent;
  outcome.remaining_extent = {};
  if (report) outcome.analysis_report_ref = report;
  await db
    .prepare(
      `UPDATE control_task SET state = 'completed', revision = revision + 1, outcome_json = ?
    WHERE id = ? AND revision = ? AND state IN ('queued','running','checked')`,
    )
    .bind(canonicalJson(outcome), taskId, row.revision)
    .run();
  return stop((await task(db, taskId))?.state ?? 'unknown');
}

/** The source revision's component is registered and admitted for both hosts. */
export async function originalRecorded(
  db: D1Database,
  revision: string,
): Promise<boolean> {
  const saved = await db
    .prepare(
      `SELECT 1 AS found FROM eligible_component WHERE source_revision_id = ?
    AND length(input_identity) = 64`,
    )
    .bind(revision)
    .first();
  return saved !== null;
}

/** Every acquisition must leave the exact kept original and admission behind. */
async function acquisitionRecorded(run: Run, recipe: Recipe): Promise<boolean> {
  const original = await readOriginal(run.github, recipe);
  if (!original) return false;
  const state = await originalState(run.db, run.objects, original);
  return state.kept && state.recorded && !state.asks;
}

/** The one registered scope a recipe for a single source revision, component and extent stages. */
function scopeAnchor(recipe: Recipe) {
  const params = recipe.parameters ?? {};
  const anchor = Array.isArray(params.sources) ? params.sources[0] : null;
  const revision =
    params.source_revision ??
    anchor?.source_revision ??
    recipeInputs(recipe).find(ref => ref.kind === 'source_revision')?.id;
  const component = params.component ?? anchor?.component;
  const extent = recipe.native_extent?.book ?? recipe.native_extent?.component;
  if (
    typeof revision !== 'string' ||
    typeof component !== 'string' ||
    typeof extent !== 'string'
  )
    return null;
  return {revision, component, extent};
}

async function registeredScope(db: D1Database, recipe: Recipe) {
  const anchor = scopeAnchor(recipe);
  if (!anchor) return null;
  const {revision, component, extent} = anchor;
  const found = await db
    .prepare(
      `SELECT c.source_id, s.id FROM eligible_component c LEFT JOIN scope s ON c.source_id = s.source_id AND s.native_scope = ?
    WHERE c.source_revision_id = ? AND c.component = ? LIMIT 2`,
    )
    .bind(extent, revision, component)
    .all<{source_id: string; id: string | null}>();
  if (found.results.length !== 1) return null;
  const item = found.results[0];
  if (item.id) return item.id;
  const id = `scope:${await sha256(canonicalJson([item.source_id, extent]))}`;
  try {
    await db
      .prepare(
        'INSERT INTO scope(id, source_id, native_scope) VALUES (?, ?, ?)',
      )
      .bind(id, item.source_id, extent)
      .run();
  } catch (error) {
    const saved = await db
      .prepare('SELECT id FROM scope WHERE source_id = ? AND native_scope = ?')
      .bind(item.source_id, extent)
      .first<{id: string}>();
    if (!saved) throw error;
    return saved.id;
  }
  return id;
}

/** The scope a build stages is pinned once, so every unit and every retry names the same
 *  generation and the basis that was active when the task started. */
async function ensurePin(run: Run, recipe: Recipe): Promise<ScopePin | string> {
  const {db, taskId, scope} = run;
  const row = (await task(db, taskId))!;
  const existing = (JSON.parse(row.outcome_json) as Outcome).scope_pin;
  if (existing) return existing;
  const scopeId =
    typeof scope.constraints.scope_id === 'string'
      ? scope.constraints.scope_id
      : await registeredScope(db, recipe);
  if (!scopeId)
    return 'no single registered scope follows from the recipe; name constraints.scope_id';
  const active = await db
    .prepare(
      `SELECT s.active_generation AS generation, g.basis_digest AS basis,
      (SELECT COALESCE(MAX(n.generation), 0) FROM scope_generation n WHERE n.scope_id = s.id) AS newest
    FROM scope s LEFT JOIN scope_generation g
      ON g.scope_id = s.id AND g.generation = s.active_generation WHERE s.id = ?`,
    )
    .bind(scopeId)
    .first<{generation: number | null; basis: string | null; newest: number}>();
  const correcting = (recipe.units ?? []).some(unit =>
    String(unit.native_extent.operation ?? '').startsWith('correct'),
  );
  if (correcting && !active?.generation)
    return `scope ${scopeId} has no active generation to correct`;
  const pin: ScopePin = {
    scope_id: scopeId,
    generation: correcting ? active!.generation! : (active?.newest ?? 0) + 1,
    expected_scope_basis: active?.basis ?? null,
  };
  await setOutcome(db, row, outcome => {
    outcome.scope_pin ??= pin;
  });
  return (JSON.parse((await task(db, taskId))!.outcome_json) as Outcome)
    .scope_pin!;
}

/** The operation records the succeeded units saved: the candidate basis and any correction. */
async function evidenceOf(
  objects: ObjectStore | null,
  succeeded: Map<string, JobResult>,
) {
  let basis: string | null = null;
  let batch: CorrectionBatch | null = null;
  for (const result of succeeded.values())
    for (const ref of result.output_refs) {
      const record = await operationOf(objects, ref);
      const found = record?.payload.batch as CorrectionBatch | undefined;
      if (found) batch = found;
      const named = record?.payload.candidate_basis;
      if (typeof named === 'string') basis = named;
    }
  return {basis: batch ? batch.resulting_basis : basis, batch};
}

/** Build step: run the recipe's units, then Control's own checks and, if the task lists it, the publication. */
async function buildStep(run: Run): Promise<Progress> {
  const {db, env, taskId, scope} = run;
  const pinned = await pinnedRecipe(run, 'build');
  if ('done' in pinned) return pinned.done;
  const {recipe} = pinned;
  const unlifted = await liftExclusions(env, (await task(db, taskId))!);
  if (unlifted) return blockWith(db, taskId, unlifted);
  const pin = await ensurePin(run, recipe);
  if (typeof pin === 'string') return blockWith(db, taskId, pin);
  const ran = await runUnits(run, recipe, 'build');
  if ('done' in ran) return ran.done;
  let row = (await task(db, taskId))!;
  // A finished build waits, checked, for a later task that publishes it; it is not checked again.
  if (
    row.state === 'checked' &&
    !has(scope, 'select') &&
    (JSON.parse(row.outcome_json) as Outcome).candidate
  )
    return stop(row.state);
  await setOutcome(db, row, outcome => {
    outcome.completed_extent = scope.extent;
    outcome.remaining_extent = {};
  });
  row = (await task(db, taskId))!;
  if (
    !pinnedTo(recipe, 'build')(row) ||
    !['queued', 'running', 'checked'].includes(row.state)
  )
    return stop(row.state);
  const quality = [...recipe.units!]
    .reverse()
    .map(unit => ran.succeeded.get(unit.unit_id))
    .find(result => result?.quality_receipt_ref)?.quality_receipt_ref;
  const {basis, batch} = await evidenceOf(env.records, ran.succeeded);
  // Quality passed for every unit: Control's own scope check, then the conditional publication.
  return checkAndPublish(env, row, quality ?? null, basis, batch);
}

/** The task must ask for what the recipe makes: its extent exactly, and only its capabilities. */
function recipeFit(
  scope: Scope,
  recipe: Recipe,
  which: Which,
): string | undefined {
  const fetches = fetchesOnly(recipe);
  if (which === 'fetch' && !fetches)
    return 'the recipe has nothing to fetch; a fetch step names a fetch recipe';
  if (which === 'build' && fetches)
    return 'a fetch recipe cannot build; a build step names a build recipe';
  const missing = recipeInputs(recipe).filter(
    item =>
      !scope.inputs.some(ref => ref.kind === item.kind && ref.id === item.id),
  );
  if (missing.length)
    return `the recipe needs these inputs: ${missing.map(item => `${item.kind} ${item.id}`).join(', ')}`;
  return which === 'fetch' ? fetchFit(scope, recipe) : buildFit(scope, recipe);
}

function fetchFit(scope: Scope, recipe: Recipe): string | undefined {
  if (
    has(scope, 'analyse') &&
    !has(scope, 'build') &&
    scope.inputs.length !== recipeInputs(recipe).length
  )
    return 'an analysis names only the inputs of its fetch recipe';
  if (
    recipe.adapter?.name === 'acquire-only' &&
    recipe.adapter.method_version === 'acquire-only/1'
  ) {
    const problem = acquireOnlyFit(scope);
    if (problem) return problem;
  }
  // Alone, the fetch describes what it keeps; before a build, the build's extent is the task's.
  if (
    !has(scope, 'build') &&
    canonicalJson(scope.extent) !== canonicalJson(recipe.native_extent ?? {})
  )
    return `the task extent must be the recipe's extent ${canonicalJson(recipe.native_extent)}`;
  return undefined;
}

function acquireOnlyFit(scope: Scope): string | undefined {
  if (
    scope.inputs.some(
      ref =>
        (ref.kind === 'source_revision' || ref.kind === 'acquisition') &&
        (ref.sha256 !== undefined || ref.byte_count !== undefined),
    )
  )
    return 'acquire inputs must omit sha256 and byte_count; the manifest pins the expected digest';
  return undefined;
}

function buildFit(scope: Scope, recipe: Recipe): string | undefined {
  if (scope.capabilities.length === 0)
    return 'capabilities: a build must request output capabilities';
  if (
    recipe.native_extent &&
    canonicalJson(scope.extent) !== canonicalJson(recipe.native_extent)
  )
    return `the task extent must be the recipe's extent ${canonicalJson(recipe.native_extent)}`;
  const offered = new Set(recipe.capabilities ?? []);
  const extra = scope.capabilities.filter(
    capability => !offered.has(capability),
  );
  if (extra.length) return `the recipe does not provide ${extra.join(', ')}`;
  if (
    recipe.adapter?.name === 'stepbible-direct' ||
    recipe.adapter?.name === 'direct-retained'
  ) {
    if (scope.capabilities.length !== offered.size)
      return 'the target recipe prepares all its declared capabilities; authorize that exact set';
  }
  return undefined;
}

/** The job plan for one unit: exact dependency outputs, the pinned scope and, for a quality unit,
 *  the candidate basis its dependencies saved. */
async function unitPlan(
  run: Run,
  recipe: Recipe,
  unit: RecipeUnit,
  succeeded: Map<string, JobResult>,
): Promise<UnitPlan | {problem: string}> {
  const refs = new Map<string, ArtifactRef>();
  for (const dependency of unit.depends_on)
    for (const ref of succeeded.get(dependency)!.output_refs)
      refs.set(ref.artifact_id, ref);
  if (refs.size > 64)
    return {
      problem: `unit ${unit.unit_id} depends on more than 64 outputs; the recipe must split it`,
    };
  const plan: UnitPlan = {
    unit_id: unit.unit_id,
    kind: unit.kind,
    manifest_revision: recipe.manifest_revision!,
    recipe_revision: recipe.revision,
    native_extent: unit.native_extent,
    dependency_refs: [...refs.values()],
    ...(recipeInputs(recipe).length
      ? {
          input_refs: recipeInputs(recipe).map(input =>
            run.scope.inputs.find(ref => sameInput(ref, input))!,
          ),
        }
      : {}),
    // A fetch makes no outputs, whatever the task's build asks for.
    ...(unit.kind === 'acquire' || unit.kind === 'analyse'
      ? {required_capabilities: []}
      : unit.required_capabilities
        ? {required_capabilities: unit.required_capabilities}
        : {}),
  };
  if (unit.kind !== 'prepare' && unit.kind !== 'quality') return plan;
  return scopedUnitPlan(run, recipe, unit, succeeded, plan, refs);
}

function correctionInputNamed(scope: Scope) {
  const wanted = (
    scope.constraints.correction as {body_ref?: ArtifactRef} | undefined
  )?.body_ref;
  return (
    !!wanted &&
    scope.inputs.some(
      ref =>
        ref.kind === 'artifact' &&
        ref.id === wanted.artifact_id &&
        ref.sha256 === wanted.sha256 &&
        ref.byte_count === wanted.byte_count,
    )
  );
}

async function scopedUnitPlan(
  run: Run,
  recipe: Recipe,
  unit: RecipeUnit,
  succeeded: Map<string, JobResult>,
  plan: UnitPlan,
  refs: Map<string, ArtifactRef>,
): Promise<UnitPlan | {problem: string}> {
  const pin = (
    JSON.parse((await task(run.db, run.taskId))!.outcome_json) as Outcome
  ).scope_pin;
  if (!pin) return {problem: `unit ${unit.unit_id} has no pinned scope`};
  const originals = await retainedPins(run.db, recipe);
  if (typeof originals === 'string') return {problem: originals};
  plan.constraints = {...pin, ...originals};
  if (String(unit.native_extent.operation ?? '').startsWith('correct')) {
    if (!correctionInputNamed(run.scope))
      return {
        problem:
          'Correction must name its retained body artifact and exact digest/size',
      };
    const prior = await correctionDependencies(run.env, pin);
    if (typeof prior === 'string') return {problem: prior};
    for (const ref of prior) refs.set(ref.artifact_id, ref);
    if (refs.size > 64)
      return {problem: 'Correction exceeds bounded dependency count'};
    plan.dependency_refs = [...refs.values()];
  }
  if (unit.kind === 'quality') {
    const {basis} = await evidenceOf(
      run.env.records,
      new Map(unit.depends_on.map(id => [id, succeeded.get(id)!])),
    );
    if (!basis)
      return {
        problem: `quality unit ${unit.unit_id} has no saved candidate to check`,
      };
    plan.constraints.candidate_basis = basis;
  }
  return plan;
}

/** Jobs whose dispatch was never confirmed by a run. A dispatch is lost only when the complete
 *  list of unfinished runs has none titled with its input basis; otherwise that run is still on
 *  its way and confirms itself through the state route. */
async function lostDispatches(
  db: D1Database,
  github: GitHubActions,
  taskId: string,
  jobs: JobView[],
): Promise<string[]> {
  const notes: string[] = [];
  let active: Array<{run_id: string; title: string}> | null = null;
  try {
    active = await github.activeRuns();
    if (active === null)
      notes.push(
        'The list of unfinished runs was incomplete; unconfirmed dispatches are checked again later',
      );
  } catch (error) {
    reportError(error, {
      tool: 'control',
      stage: 'active_runs',
      code: 'github_unavailable',
      outcome: 'uncertain',
      ids: {task: taskId},
    });
    notes.push(
      'GitHub was unavailable; unconfirmed dispatches are checked again later',
    );
  }
  if (!active) return notes;
  const unconfirmed = jobs.filter(
    item =>
      item.run_id === null &&
      !active.some(run => run.title === runTitle(item.input_basis!)),
  );
  for (const job of unconfirmed) {
    const changed = await db
      .prepare(
        `UPDATE control_job SET state = 'cancelled'
    WHERE task_id = ? AND unit_id = ? AND attempt = ? AND state = 'intended' AND run_id IS NULL`,
      )
      .bind(taskId, job.unit_id, job.attempt)
      .run();
    if (changed.meta.changes)
      notes.push(
        `unit ${job.unit_id} attempt ${job.attempt}: dispatch was not confirmed by any run`,
      );
  }
  return notes;
}

/** A run that ended without delivering a result fails its job; for a stopped task, runs still
 *  going are asked to cancel again. */
async function settleRun(
  db: D1Database,
  github: GitHubActions,
  taskId: string,
  job: JobView,
  stopped: boolean,
): Promise<string | null> {
  let status: string;
  try {
    status = (await github.run(job.run_id!)).status;
  } catch {
    return null;
  }
  if (status !== 'completed')
    return stopped
      ? `unit ${job.unit_id} attempt ${job.attempt}: ${(await github.cancel(job.run_id!)) ? 'cancellation requested again' : 'cancellation request failed; retried on the next check'}`
      : null;
  const changed = await db
    .prepare(
      `UPDATE control_job SET state = ?
    WHERE task_id = ? AND unit_id = ? AND attempt = ? AND run_id = ? AND state IN ('dispatched','running')`,
    )
    .bind(
      stopped ? 'cancelled' : 'failed',
      taskId,
      job.unit_id,
      job.attempt,
      job.run_id,
    )
    .run();
  return changed.meta.changes
    ? `unit ${job.unit_id} attempt ${job.attempt}: run ended ${stopped ? 'after cancellation' : 'without a result'}`
    : null;
}

/** Bring recorded jobs in line with actual runs: a dispatch whose response was lost and that no
 *  unfinished run can still claim, and a run that ended without delivering a result. */
export async function reconcile(
  db: D1Database,
  github: GitHubActions | null,
  taskId: string,
): Promise<string[]> {
  if (!github) return [];
  const row = await task(db, taskId);
  if (!row) return [];
  // For a cancelled or superseded task, unfinished runs are cancelled again on every check
  // until GitHub reports them finished; the job rows keep this durable.
  const stopped = row.state === 'cancelled' || row.state === 'superseded';
  const jobs = (
    await db
      .prepare(
        `SELECT unit_id, attempt, kind, state, run_id, result_json, input_basis FROM control_job
    WHERE task_id = ? AND state IN ('intended','dispatched','running')`,
      )
      .bind(taskId)
      .all<JobView>()
  ).results;
  const notes =
    !stopped && jobs.some(job => job.run_id === null)
      ? await lostDispatches(db, github, taskId, jobs)
      : [];
  for (const job of jobs.filter(item => item.run_id !== null)) {
    const note = await settleRun(db, github, taskId, job, stopped);
    if (note) notes.push(note);
  }
  return notes;
}

const OPEN_PER_ROUND = 5;

/** The scheduled check: reconcile and continue a few open tasks, so work does not depend on
 *  someone asking for its status. A build whose checked candidate waits for a select task has
 *  nothing to continue and does not take a place. Failures are reported; the next round tries again. */
export async function continueOpen(
  env: Env,
  github: GitHubActions | null,
): Promise<void> {
  const open = await env.db
    .prepare(
      `SELECT id FROM control_task WHERE state IN ('queued','running')
      OR (state = 'checked' AND json_extract(outcome_json, '$.candidate') IS NULL)
    ORDER BY rowid LIMIT ?`,
    )
    .bind(OPEN_PER_ROUND)
    .all<{id: string}>();
  for (const {id} of open.results)
    try {
      await reconcile(env.db, github, id);
      await advance(env, github, id);
    } catch (error) {
      reportError(error, {
        tool: 'control',
        stage: 'scheduled_progress',
        code: 'progression_failed',
        ids: {task: id},
      });
    }
}
