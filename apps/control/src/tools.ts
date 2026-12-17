/**
 * The six Control tools (Control MCP and Task Execution §2.4). Status reads
 * only read; start dispatches each task once; cancel fences the record first.
 */
import {
  McpServer,
  type StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import {z} from 'zod';
import {GitHub, GitHubError, type Run} from './github.ts';
import {
  MAX_NOTE_CHARS,
  OPERATION_NAMES,
  SOURCE_ID,
  describeOperations,
  validateSteps,
} from './registry.ts';
import {sourceList, sourceStatus, type ManifestBucket} from './sources.ts';
import {
  CONTROL_HEAD,
  TASK_ID,
  appliedHead,
  cancelTask,
  createTask,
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
  | 'invalid_input'
  | 'not_found'
  | 'running'
  | 'configuration'
  | 'incompatible'
  | 'provider';

export class ToolFailure extends Error {
  readonly code: Code;
  readonly status?: number;

  constructor(code: Code, message: string, status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const PREFACE =
  'Read the `guidance` tool once per conversation before using Control.';
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const reply = (value: Record<string, unknown>) => ({
  content: [{type: 'text' as const, text: JSON.stringify(value)}],
  structuredContent: value,
});

/** Map any failure to a safe `{code, message}`, keeping the provider status. */
function failure(error: unknown): ToolFailure {
  if (error instanceof ToolFailure) return error;
  if (error instanceof GitHubError)
    return new ToolFailure(error.code, error.message, error.status);
  const reason = error instanceof Error ? error.message : String(error);
  return new ToolFailure('provider', `provider error: ${reason.slice(0, 200)}`);
}

async function compatible(sql: Sql) {
  const head = await appliedHead(sql);
  if (head !== CONTROL_HEAD)
    throw new ToolFailure(
      'incompatible',
      `control database head ${head ?? 'none'} differs from this Worker's ${CONTROL_HEAD}; deploy matching versions`,
    );
}

function parseCutoff(cutoff: string | undefined, now: Date): string {
  if (cutoff === undefined) return iso(now);
  const time = Date.parse(cutoff);
  if (!UTC.test(cutoff) || Number.isNaN(time) || time > now.getTime())
    throw new ToolFailure(
      'invalid_input',
      'cutoff must be an ISO 8601 UTC time not after now',
    );
  return iso(new Date(time));
}

async function startTask(
  deps: Deps,
  input: {note: string; steps: unknown[]; cutoff?: string},
) {
  const now = deps.now?.() ?? new Date();
  const cutoff = parseCutoff(input.cutoff, now);
  let steps;
  try {
    steps = validateSteps(input.steps, input.note);
  } catch (error) {
    throw new ToolFailure('invalid_input', (error as Error).message);
  }
  const github = deps.github();
  await github.token();
  await compatible(deps.sql);
  const id = newTaskId(now);
  const created = iso(now);
  await createTask(deps.sql, {
    id,
    instance: deps.instance,
    note: input.note,
    steps: JSON.stringify(steps),
    created,
    cutoff,
  });
  const dispatched = await github
    .dispatch(deps.instance, id)
    .catch(() => ({outcome: 'unknown' as const, status: undefined}));
  try {
    const at = iso(deps.now?.() ?? new Date());
    await recordDispatch(deps.sql, id, dispatched.outcome, at);
    if (dispatched.outcome === 'ok')
      await linkRun(deps.sql, id, dispatched.runId, at);
  } catch (error) {
    throw new ToolFailure(
      'provider',
      `task ${id} dispatch ${dispatched.outcome} was not recorded (${failure(error).message}); read task_status`,
    );
  }
  const row = (await readTask(deps.sql, id))!;
  const status = 'status' in dispatched ? dispatched.status : undefined;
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

async function oneTask(deps: Deps, id: string) {
  const row = await readTask(deps.sql, id);
  if (!row) throw new ToolFailure('not_found', `no task ${id}`);
  const run = await linkedRun(deps, row);
  return {
    task: row.id,
    note: row.note,
    steps: JSON.parse(row.steps) as unknown,
    created: row.created,
    cutoff: row.cutoff,
    status: taskStatus(row, run && 'status' in run ? run.status : null),
    run,
    result: row.result ? (JSON.parse(row.result) as unknown) : null,
  };
}

async function taskList(deps: Deps) {
  const rows = await listTasks(deps.sql);
  const tasks = [];
  for (const row of rows) {
    const run = needsRun(row) ? await deps.github().run(row.run_id!) : null;
    tasks.push({
      task: row.id,
      note: row.note,
      created: row.created,
      status: taskStatus(row, run?.status),
    });
  }
  return {tasks};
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
  if (row.run_id !== null) {
    // Best effort: a run of a cancelled task can never claim it.
    try {
      const run = await github.run(row.run_id);
      if (run.status !== 'completed') {
        const accepted = await github.cancel(row.run_id);
        deps.log?.({
          component: 'control',
          operation: 'run cancel',
          outcome: accepted ? 'requested' : 'refused',
        });
      }
    } catch (error) {
      const {message, status} = failure(error);
      deps.log?.({
        component: 'control',
        operation: 'run cancel',
        outcome: 'failed',
        reason: message,
        status,
      });
    }
  }
  return {task: id, status: 'cancelled'};
}

const taskId = z.string().regex(TASK_ID);
const step = z.strictObject({
  op: z.enum(OPERATION_NAMES),
  source: z.string().optional(),
  args: z.record(z.string(), z.unknown()).optional(),
});

const SCHEMAS = {
  guidance: z.strictObject({}),
  operations: z.strictObject({}),
  start_task: z.strictObject({
    note: z.string().min(1).max(MAX_NOTE_CHARS),
    steps: z.array(step),
    cutoff: z
      .string()
      .optional()
      .describe('ISO 8601 UTC time of the original task, for reissued work'),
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
) {
  return async (raw: unknown) => {
    const started = Date.now();
    try {
      const parsed = SCHEMAS[name].safeParse(raw ?? {});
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
      });
      return reply(value);
    } catch (error) {
      const {code, message, status} = failure(error);
      deps.log?.({
        component: 'control',
        tool: name,
        outcome: 'error',
        code,
        reason: message,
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
  start_task:
    "Starts one task from the administrator's instruction (note) and its ordered steps. Dispatched once; returns the task, its run ID and status.",
  task_status:
    'Reads one task with its run and result, or without task the ten newest tasks. Changes nothing.',
  cancel_task:
    "Cancels a task that no run has claimed and asks GitHub to cancel its run; repeat to request the run's cancellation again.",
  source_status:
    "Reads one source manifest's status, or without source up to 40 sources in id order with a cursor for the rest.",
};

/** The Control MCP server for one request; `guidance` is the bundled Maintenance guidance. */
export function controlServer(deps: Deps, guidance: string): McpServer {
  const server = new McpServer(
    {name: 'css-control', version: '1.0.0'},
    {instructions: guidance},
  );
  const operations = {operations: describeOperations()};
  const handlers: {
    [N in Name]: (args: Args<N>) => Promise<Record<string, unknown>>;
  } = {
    guidance: async () => ({guidance}),
    operations: async () => operations,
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
        inputSchema: advertised(SCHEMAS[name]),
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
      ),
    );
  return server;
}
