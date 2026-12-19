/**
 * The seven Control tools (Control MCP and Task Execution §2.4). Status reads
 * and planning only read; start dispatches each confirmed plan once; cancel
 * fences the record first.
 */
import {
  McpServer,
  type StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import {z} from 'zod';
import {guidanceCode} from '@css/platform/src/index.ts';
import {GitHub, GitHubError, type Run} from './github.ts';
import {PlanError, nextAction, planTask, type PlanInput} from './plan.ts';
import {
  MAX_NOTE_CHARS,
  OPERATION_NAMES,
  SOURCE_ID,
  describeOperations,
} from './registry.ts';
import {sourceList, sourceStatus, type ManifestBucket} from './sources.ts';
import {
  CONTROL_HEAD,
  TASK_ID,
  appliedHead,
  cancelTask,
  admitTask,
  linkRun,
  listTasks,
  needsRun,
  newTaskId,
  readTask,
  recordDispatch,
  taskStatus,
  type Sql,
  type TaskRow,
} from './tasks.ts';

export interface Deps {
  instance: string;
  sql: Sql;
  bucket: ManifestBucket;
  /** Control's GitHub App client; throws a configuration error until the key is entered. */
  github: () => GitHub;
  now?: () => Date;
  log?: (line: Record<string, unknown>) => void;
}

type Code =
  | 'guidance'
  | 'invalid_input'
  | 'prerequisite'
  | 'busy'
  | 'plan'
  | 'not_found'
  | 'running'
  | 'configuration'
  | 'incompatible'
  | 'provider';

/**
 * A tool failure: `message` goes to the host; `reason` is the fixed, safe text
 * for logs, never argument or provider content.
 */
export class ToolFailure extends Error {
  readonly code: Code;
  readonly status?: number;
  readonly reason: string;

  constructor(
    code: Code,
    message: string,
    options: {status?: number; reason?: string} = {},
  ) {
    super(message);
    this.code = code;
    this.status = options.status;
    this.reason = options.reason ?? code.replace('_', ' ');
  }
}

export const INSTRUCTIONS =
  'Canonical Scripture Study Control: maintenance of the study sources. ' +
  'Before any other tool, call `guidance` and follow the guidance it returns. ' +
  '`start_task` and `cancel_task` need the `code` given at the end of that result. ' +
  'If that guidance is no longer in this conversation, call `guidance` again.';
const PREFACE =
  'Call `guidance` first if its result is not in this conversation.';

/** The tools that change state and so require the guidance code (Control §2.6). */
const GATED = new Set(['start_task', 'cancel_task']);
const codes = new Map<string, Promise<string>>();

/** The guidance code: computed once per guidance text and stored nowhere else. */
export function controlCode(guidance: string): Promise<string> {
  let code = codes.get(guidance);
  if (!code) {
    code = guidanceCode('maintenance', guidance);
    codes.set(guidance, code);
  }
  return code;
}

/** The `guidance` result: the file, then the generated code section. */
async function guidanceText(guidance: string) {
  return (
    `${guidance.trimEnd()}\n\n## Guidance code\n\n` +
    'Pass this `code` to `start_task` and `cancel_task`. Keep it only together with this guidance; ' +
    'if this guidance is no longer in your context, call `guidance` again.\n\n' +
    `code: \`${await controlCode(guidance)}\`\n`
  );
}
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

const reply = (value: Record<string, unknown>) => ({
  content: [{type: 'text' as const, text: JSON.stringify(value)}],
  structuredContent: value,
});

const ERROR_NAMES = ['TypeError', 'SyntaxError', 'RangeError', 'Error'];

/** A recognized category of an unexpected error, never its text. */
export function errorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const d1 = /^(D1_[A-Z_]{1,40})\b/.exec(message)?.[1];
  if (d1) return d1;
  const name = error instanceof Error ? error.name : '';
  return ERROR_NAMES.includes(name) ? name : 'unrecognized error';
}

/** Map any failure to a safe `{code, message}`, keeping the provider status. */
export function failure(error: unknown): ToolFailure {
  if (error instanceof ToolFailure) return error;
  if (error instanceof PlanError)
    return new ToolFailure(error.code, error.message);
  if (error instanceof GitHubError)
    return new ToolFailure(error.code, error.message, {
      status: error.status,
      reason: error.message,
    });
  const reason = `provider error (${errorCategory(error)})`;
  return new ToolFailure('provider', reason, {reason});
}

async function compatible(sql: Sql) {
  const head = await appliedHead(sql);
  if (head !== CONTROL_HEAD)
    throw new ToolFailure(
      'incompatible',
      `control database head ${head ?? 'none'} differs from this Worker's ${CONTROL_HEAD}; deploy matching versions`,
      {reason: 'control head differs'},
    );
}

/** The planning context over this request's stores (§2.8). */
function plan(deps: Deps, input: PlanInput) {
  return planTask(
    {
      instance: deps.instance,
      sql: deps.sql,
      bucket: deps.bucket,
      now: deps.now?.() ?? new Date(),
      statusOf: row => currentStatus(deps, row),
    },
    input,
  );
}

async function planOnly(deps: Deps, input: PlanInput) {
  await compatible(deps.sql);
  return {...(await plan(deps, input)).plan};
}

async function startTask(deps: Deps, input: PlanInput & {plan: string}) {
  await compatible(deps.sql);
  const {plan: planned, admission} = await plan(deps, input);
  if (planned.plan !== input.plan)
    throw new ToolFailure(
      'plan',
      'The plan no longer matches the current state; call `plan_task` again and start with its plan.',
      {reason: 'plan differs'},
    );
  const github = deps.github();
  await github.token();
  const now = deps.now?.() ?? new Date();
  const id = newTaskId(now);
  const created = iso(now);
  const admitted = await admitTask(
    deps.sql,
    {
      id,
      instance: deps.instance,
      note: input.note,
      steps: JSON.stringify(planned.steps),
      created,
      cutoff: planned.cutoff ?? created,
    },
    admission,
  );
  if (!admitted)
    throw new ToolFailure(
      'plan',
      'Another task was started while this one was planned; call `plan_task` again and start with its plan.',
      {reason: 'admission refused'},
    );
  const dispatched = await github
    .dispatch(deps.instance, id)
    .catch(() => ({outcome: 'unknown' as const, status: undefined}));
  const status = 'status' in dispatched ? dispatched.status : undefined;
  deps.log?.({
    component: 'control',
    operation: 'dispatch',
    task: id,
    outcome: dispatched.outcome,
    ...(status ? {status} : {}),
  });
  let row: TaskRow;
  try {
    const at = iso(deps.now?.() ?? new Date());
    await recordDispatch(deps.sql, id, dispatched.outcome, at);
    if (dispatched.outcome === 'ok')
      await linkRun(deps.sql, id, dispatched.runId, at);
    row = (await readTask(deps.sql, id))!;
  } catch (error) {
    // The run may exist and will link itself by its claim; the host must know the task.
    throw new ToolFailure(
      'provider',
      `task ${id}: dispatch ${dispatched.outcome}, but recording it failed (${errorCategory(error)}); read task_status for task ${id}, and cancel_task it before reissuing if it stays unconfirmed`,
      {reason: `dispatch ${dispatched.outcome} not recorded`},
    );
  }
  return {
    task: id,
    run_id: row.run_id,
    status: taskStatus(row),
    ...(dispatched.outcome === 'ok'
      ? {}
      : {
          reason: `dispatch ${dispatched.outcome}${status ? ` (HTTP ${status})` : ''}`,
        }),
  };
}

const runView = (run: Run) => ({
  id: run.id,
  url: run.url,
  status: run.status,
  conclusion: run.conclusion,
});

/** Read the linked run; required when the status depends on it, otherwise best effort. */
async function linkedRun(deps: Deps, row: TaskRow) {
  if (row.run_id === null) return null;
  try {
    return runView(await deps.github().run(row.run_id));
  } catch (error) {
    if (needsRun(row)) throw error;
    const {message, status} = failure(error);
    return {
      id: row.run_id,
      error: message,
      ...(status ? {status_code: status} : {}),
    };
  }
}

/**
 * The record and its linked run. The record is read again after the run, so a
 * completed run is never combined with an older record: a run that claimed,
 * completed and then finished is reported `done`, never `failed before claim`.
 */
async function observe(deps: Deps, row: TaskRow) {
  const run = await linkedRun(deps, row);
  if (!run) return {row, run};
  return {row: (await readTask(deps.sql, row.id)) ?? row, run};
}

const runStatus = (run: Awaited<ReturnType<typeof linkedRun>>) =>
  run && 'status' in run ? run.status : null;

/** A task's status, reading its run only when the status depends on it. */
async function currentStatus(deps: Deps, first: TaskRow) {
  if (!needsRun(first)) return taskStatus(first);
  const {row, run} = await observe(deps, first);
  return taskStatus(row, runStatus(run));
}

async function oneTask(deps: Deps, id: string) {
  await compatible(deps.sql);
  const first = await readTask(deps.sql, id);
  if (!first) throw new ToolFailure('not_found', `no task ${id}`);
  const {row, run} = await observe(deps, first);
  const status = taskStatus(row, runStatus(run));
  return {
    task: row.id,
    note: row.note,
    steps: JSON.parse(row.steps) as unknown,
    created: row.created,
    cutoff: row.cutoff,
    status,
    run,
    result: row.result ? (JSON.parse(row.result) as unknown) : null,
    next: nextAction(row, status),
  };
}

async function taskList(deps: Deps) {
  await compatible(deps.sql);
  const tasks = [];
  for (const first of await listTasks(deps.sql)) {
    const {row, run} = needsRun(first)
      ? await observe(deps, first)
      : {row: first, run: null};
    tasks.push({
      task: row.id,
      note: row.note,
      created: row.created,
      status: taskStatus(row, runStatus(run)),
    });
  }
  return {tasks};
}

/** Ask GitHub to cancel a linked run that has not completed; the outcome, never a raw error. */
async function cancelRun(deps: Deps, github: GitHub, runId: number) {
  let outcome: string;
  let status: number | undefined;
  try {
    const run = await github.run(runId);
    if (run.status === 'completed') outcome = 'not needed';
    else {
      status = await github.cancel(runId);
      outcome = status === 202 ? 'requested' : 'refused';
    }
  } catch (error) {
    const failed = failure(error);
    outcome = `failed: ${failed.reason}`;
    status = failed.status;
  }
  deps.log?.({
    component: 'control',
    operation: 'run cancel',
    outcome,
    ...(status ? {status} : {}),
  });
  return `${outcome}${status && outcome !== 'requested' ? ` (HTTP ${status})` : ''}`;
}

async function cancel(deps: Deps, id: string) {
  const github = deps.github();
  await compatible(deps.sql);
  const now = iso(deps.now?.() ?? new Date());
  if (!(await cancelTask(deps.sql, id, now))) {
    const row = await readTask(deps.sql, id);
    if (!row) throw new ToolFailure('not_found', `no task ${id}`);
    if (row.done) return {task: id, status: 'done'};
    throw new ToolFailure('running', `task ${id} has been claimed by its run`);
  }
  const row = (await readTask(deps.sql, id))!;
  // Best effort: a run of a cancelled task can never claim it.
  return {
    task: id,
    status: 'cancelled',
    ...(row.run_id === null
      ? {}
      : {run_cancel: await cancelRun(deps, github, row.run_id)}),
  };
}

const taskId = z.string().regex(TASK_ID);
const step = z.strictObject({
  op: z.enum(OPERATION_NAMES),
  source: z.string().optional(),
  args: z.record(z.string(), z.unknown()).optional(),
});

const task = {
  note: z.string().min(1).max(MAX_NOTE_CHARS),
  steps: z.array(step),
  reissues: taskId
    .optional()
    .describe('The task whose unfinished work this is; its cutoff is kept'),
};

const SCHEMAS = {
  guidance: z.strictObject({}),
  operations: z.strictObject({}),
  plan_task: z.strictObject(task),
  start_task: z.strictObject({
    ...task,
    plan: z
      .string()
      .describe('The `plan` returned by `plan_task` for this input'),
  }),
  task_status: z.strictObject({task: taskId.optional()}),
  cancel_task: z.strictObject({task: taskId}),
  source_status: z.strictObject({
    source: z.string().optional(),
    cursor: z.string().optional(),
  }),
};
type Name = keyof typeof SCHEMAS;
type Args<N extends Name> = z.infer<(typeof SCHEMAS)[N]>;

/**
 * The schema as advertised to the host. The SDK's own check is a pass-through
 * so that invalid arguments reach the tool and fail as `invalid_input`.
 */
function advertised(schema: z.ZodType): StandardSchemaWithJSON {
  const standard = schema['~standard'];
  return {'~standard': {...standard, validate: value => ({value})}};
}

/** Validate, run, and return the result or a `{code, message}` failure with one safe log line. */
function tool<N extends Name>(
  deps: Deps,
  name: N,
  handler: (args: Args<N>) => Promise<Record<string, unknown>>,
  guidance: string,
) {
  return async (raw: unknown) => {
    const started = Date.now();
    try {
      let input = raw ?? {};
      if (GATED.has(name)) {
        const {code, ...rest} = (
          typeof input === 'object' ? input : {}
        ) as Record<string, unknown>;
        if (code !== (await controlCode(guidance)))
          throw new ToolFailure(
            'guidance',
            'Call `guidance`, follow it and repeat this call with the `code` given at the end of its result.',
            {reason: 'guidance code missing or wrong'},
          );
        input = rest;
      }
      const parsed = SCHEMAS[name].safeParse(input);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new ToolFailure(
          'invalid_input',
          `${issue.path.join('.') || 'arguments'}: ${issue.message}`,
        );
      }
      const value = await handler(parsed.data as Args<N>);
      const items = Object.values(value).find(Array.isArray);
      deps.log?.({
        component: 'control',
        tool: name,
        outcome: 'ok',
        ms: Date.now() - started,
        ...(items ? {count: items.length} : {}),
        ...(typeof value.status === 'string'
          ? {task_status: value.status}
          : {}),
      });
      return reply(value);
    } catch (error) {
      const {code, message, status, reason} = failure(error);
      deps.log?.({
        component: 'control',
        tool: name,
        outcome: 'error',
        code,
        reason,
        status,
        ms: Date.now() - started,
      });
      return {...reply({code, message}), isError: true};
    }
  };
}

async function source(deps: Deps, {source, cursor}: Args<'source_status'>) {
  if (source === undefined) return sourceList(deps.bucket, cursor);
  if (!SOURCE_ID.test(source))
    throw new ToolFailure('invalid_input', 'source must be a source id');
  const view = await sourceStatus(deps.bucket, source);
  if (!view) throw new ToolFailure('not_found', `no manifest for ${source}`);
  return view;
}

const DESCRIPTIONS: Record<Name, string> = {
  guidance: 'Returns the Maintenance guidance.',
  operations:
    'Lists the registered operations with their purpose, target and argument schema.',
  plan_task:
    "Plans one task from the administrator's instruction (note) and its ordered steps against the current source state: checks order and prerequisites, refuses overlap with unfinished tasks and adds derived steps. Returns the plan and its `plan` hash. Changes nothing.",
  start_task:
    'Starts the task planned by `plan_task`, given the same input and its `plan`; refused when the plan no longer matches. Needs the code from `guidance`. Dispatched once; returns the task, its run ID and status.',
  task_status:
    'Reads one task with its run, result and next action, or without task the ten newest tasks. Changes nothing.',
  cancel_task:
    "Cancels a task that no run has claimed and asks GitHub to cancel its run; repeat to request the run's cancellation again. Needs the code from `guidance`.",
  source_status:
    "Reads one source manifest's status, or without source up to 40 sources in id order with a cursor for the rest.",
};

/** The Control MCP server for one request: the pointer as `instructions`; `guidance` is the bundled Maintenance guidance. */
export function controlServer(deps: Deps, guidance: string): McpServer {
  const server = new McpServer(
    {name: 'css-control', version: '1.2.0'},
    {instructions: INSTRUCTIONS},
  );
  const operations = {operations: describeOperations()};
  const handlers: {
    [N in Name]: (args: Args<N>) => Promise<Record<string, unknown>>;
  } = {
    guidance: async () => ({guidance: await guidanceText(guidance)}),
    operations: async () => operations,
    plan_task: args => planOnly(deps, args),
    start_task: args => startTask(deps, args),
    task_status: ({task}) => (task ? oneTask(deps, task) : taskList(deps)),
    cancel_task: ({task}) => cancel(deps, task),
    source_status: args => source(deps, args),
  };
  for (const name of Object.keys(SCHEMAS) as Name[])
    server.registerTool(
      name,
      {
        description: `${PREFACE} ${DESCRIPTIONS[name]}`,
        inputSchema: advertised(
          GATED.has(name)
            ? (SCHEMAS[name] as z.ZodObject).extend({code: z.string()})
            : SCHEMAS[name],
        ),
        annotations: {
          readOnlyHint: name !== 'start_task' && name !== 'cancel_task',
        },
      },
      tool(
        deps,
        name,
        handlers[name] as (
          args: Args<Name>,
        ) => Promise<Record<string, unknown>>,
        guidance,
      ),
    );
  return server;
}
