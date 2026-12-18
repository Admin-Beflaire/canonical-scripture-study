/** The run's side of the task protocol (Source Preparation §2.2, Control §2.2–2.3). */
import {MAX_RESULT_BYTES, validateSteps} from '@css/control/registry';
import type {
  ErrorCode,
  Step,
  StepResult,
  TaskResult,
} from '@css/control/registry';
import {claimTask, readTask, writeResult} from '@css/control/tasks';
import type {RunIdentity, Sql} from '@css/control/tasks';
import {MAX_ITEMS} from './config.ts';
import {newCounters} from './context.ts';
import type {Context, Counters} from './context.ts';
import {OpError} from './errors.ts';
import type {Handlers} from './ops/types.ts';

export interface RunDeps {
  control: Sql;
  run: RunIdentity;
  commit: string;
  handlers: Handlers;
  /** The step context for this task, counting into `counters`. */
  context(cutoff: string, counters: Counters): Context;
  now(): Date;
  log(line: string): void;
}

export type Outcome = 'done' | 'failed' | 'not claimed';

const iso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** A safe public reason: authored messages only, otherwise the error's class and place. */
function publicReason(error: unknown): string {
  if (error instanceof OpError)
    return error.authored ? error.message : 'see the task result for details';
  const where = /\/(src|sources)\/([^:)]+:\d+)/
    .exec((error as Error)?.stack ?? '')
    ?.slice(1)
    .join('/');
  return `${(error as Error)?.name ?? 'Error'}${where ? ' at ' + where : ''}`;
}

function failure(
  error: unknown,
  step: number,
): NonNullable<TaskResult['error']> {
  const code: ErrorCode = error instanceof OpError ? error.code : 'internal';
  const message = error instanceof Error ? error.message : String(error);
  const items = error instanceof OpError ? error.items : [];
  return {
    step,
    code,
    message: message.slice(0, 2000),
    ...(items.length
      ? {items: items.slice(0, MAX_ITEMS), total: items.length}
      : {}),
  };
}

/** Keep the result within the registry bound by cutting located items first. */
function serialized(result: TaskResult): string {
  let json = JSON.stringify(result);
  while (json.length > MAX_RESULT_BYTES && result.error?.items?.length) {
    result.error.items = result.error.items.slice(
      0,
      Math.floor(result.error.items.length / 2),
    );
    json = JSON.stringify(result);
  }
  return json;
}

function stepLine(i: number, total: number, step: StepResult): string {
  const counts =
    step.r2 && step.d1
      ? ` put=${step.r2.put} get=${step.r2.get} deleted=${step.r2.delete} rows_read=${step.d1.rows_read} rows_written=${step.d1.rows_written}`
      : '';
  return `${i + 1}/${total} ${step.outcome} ms=${step.ms}${counts}`;
}

/** Run one step with fresh counters; the entry reports what it wrote, also on failure. */
async function runStep(
  deps: RunDeps,
  cutoff: string,
  step: Step,
  i: number,
  total: number,
  result: TaskResult,
): Promise<void> {
  const counters = newCounters();
  const started = Date.now();
  const entry: StepResult = {
    i,
    op: step.op,
    ...(step.source ? {source: step.source} : {}),
  };
  result.steps.push(entry);
  try {
    Object.assign(
      entry,
      (await deps.handlers[step.op](deps.context(cutoff, counters), step)) ??
        {},
    );
    entry.outcome = 'ok';
  } catch (error) {
    entry.outcome = 'failed';
    result.error = failure(error, i);
    deps.log(
      `${i + 1}/${total} failed ${result.error.code}: ${publicReason(error)}`,
    );
  }
  Object.assign(entry, {
    ms: Date.now() - started,
    objects: counters.objects,
    r2: counters.r2,
    d1: counters.d1,
  });
  deps.log(stepLine(i, total, entry));
}

export async function executeTask(deps: RunDeps): Promise<Outcome> {
  const {run, control} = deps;
  if (!(await claimTask(control, run, iso(deps.now())))) {
    deps.log(
      run.attempt !== 1
        ? 'not claimed: a preparation run executes its task once (re-run attempt)'
        : 'not claimed: the task is done, cancelled, linked to another run or of another instance',
    );
    return 'not claimed';
  }
  const task = (await readTask(control, run.task))!;
  const result: TaskResult = {
    commit: deps.commit,
    started: iso(deps.now()),
    steps: [],
  };
  const write = async (done = false) => {
    if (
      await writeResult(control, run, serialized(result), iso(deps.now()), done)
    )
      return true;
    deps.log('failed: the task result could not be written (fence refused)');
    return false;
  };
  let steps: Step[];
  try {
    steps = validateSteps(JSON.parse(task.steps), task.note);
  } catch (error) {
    result.error = failure(new OpError('input', (error as Error).message), 0);
    result.finished = iso(deps.now());
    await write();
    // The validation message can quote task arguments, which stay private in the result.
    deps.log(
      '0/0 failed input: the task steps do not validate; see the task result',
    );
    return 'failed';
  }
  for (const [i, step] of steps.entries()) {
    await runStep(deps, task.cutoff, step, i, steps.length, result);
    if (result.error) result.finished = iso(deps.now());
    if (!(await write()) || result.error) {
      deps.log('failed');
      return 'failed';
    }
  }
  result.finished = iso(deps.now());
  if (!(await write(true))) return 'failed';
  deps.log('done');
  return 'done';
}
