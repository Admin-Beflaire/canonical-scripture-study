/**
 * Task record statements (Control MCP and Task Execution §2.2), shared by the
 * Control Worker and the preparation run. Every update is one conditional
 * statement on the row, so link, claim, results and cancellation agree
 * whatever their order. No Worker or Node dependency.
 */

/** The applied head this code was built for (§2.7); a test keeps it equal to `migrations/control/`. */
export const CONTROL_HEAD = '0001_control_schema.sql';
export const TASK_ID = /^[A-Za-z0-9-]{1,64}$/;

/** One statement at a time over D1: the Worker binding, the D1 HTTP API or local SQLite in tests. */
export interface Sql {
  /** Run an update and return the number of rows it matched (`meta.changes`). */
  run(sql: string, params: unknown[]): Promise<number>;
  all<T>(sql: string, params: unknown[]): Promise<T[]>;
}

export interface TaskRow {
  id: string;
  instance: string;
  note: string;
  steps: string;
  created: string;
  cutoff: string;
  dispatch: 'ok' | 'refused' | 'unknown' | null;
  run_id: number | null;
  claimed: string | null;
  result: string | null;
  done: 0 | 1;
  void: 0 | 1;
  updated: string;
}

export type Dispatch = 'ok' | 'refused' | 'unknown';

/** A new task identifier: 't-' YYYYMMDD '-' 8 lowercase hex. */
export function newTaskId(now: Date): string {
  const day = now.toISOString().slice(0, 10).replaceAll('-', '');
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `t-${day}-${hex}`;
}

export async function appliedHead(sql: Sql): Promise<string | null> {
  const [row] = await sql.all<{head: string | null}>(
    'SELECT max(name) AS head FROM d1_migrations',
    [],
  );
  return row?.head ?? null;
}

export async function readTask(sql: Sql, id: string): Promise<TaskRow | null> {
  const [row] = await sql.all<TaskRow>('SELECT * FROM task WHERE id = ?1', [
    id,
  ]);
  return row ?? null;
}

export function listTasks(sql: Sql, limit = 10): Promise<TaskRow[]> {
  return sql.all<TaskRow>(
    'SELECT * FROM task ORDER BY created DESC, id DESC LIMIT ?1',
    [limit],
  );
}

/** Tasks that may still be unfinished: neither done nor cancelled, dispatch not refused, created since `since`. */
export function openCandidates(sql: Sql, since: string): Promise<TaskRow[]> {
  return sql.all<TaskRow>(
    "SELECT * FROM task WHERE done = 0 AND void = 0 AND (dispatch IS NULL OR dispatch <> 'refused') AND created >= ?1 ORDER BY created, id",
    [since],
  );
}

/**
 * The admission mark (Control §2.2): the highest rowid of any task. Rows are
 * never deleted and SQLite gives a new row a rowid above the current maximum,
 * so every task inserted after the mark is read has a higher rowid, whatever
 * its later state.
 */
export async function admissionMark(sql: Sql): Promise<number> {
  const [row] = await sql.all<{mark: number}>(
    'SELECT coalesce(max(rowid), 0) AS mark FROM task',
    [],
  );
  return row?.mark ?? 0;
}

type NewTask = Pick<
  TaskRow,
  'id' | 'instance' | 'note' | 'steps' | 'created' | 'cutoff'
>;

export async function createTask(sql: Sql, task: NewTask): Promise<void> {
  await sql.run(
    'INSERT INTO task (id, instance, note, steps, created, cutoff, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5)',
    [task.id, task.instance, task.note, task.steps, task.created, task.cutoff],
  );
}

/**
 * Insert a planned task in one conditional statement, only while no task has
 * been inserted since its plan read `mark`, so a start never rests on a
 * reading another admission has overtaken, even one already finished. False
 * when refused.
 */
export async function admitTask(
  sql: Sql,
  task: NewTask,
  mark: number,
): Promise<boolean> {
  return (
    (await sql.run(
      'INSERT INTO task (id, instance, note, steps, created, cutoff, updated) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?5 WHERE NOT EXISTS (SELECT 1 FROM task WHERE rowid > ?7)',
      [
        task.id,
        task.instance,
        task.note,
        task.steps,
        task.created,
        task.cutoff,
        mark,
      ],
    )) === 1
  );
}

export async function recordDispatch(
  sql: Sql,
  id: string,
  outcome: Dispatch,
  now: string,
): Promise<void> {
  await sql.run('UPDATE task SET dispatch = ?2, updated = ?3 WHERE id = ?1', [
    id,
    outcome,
    now,
  ]);
}

/** Link the run from the dispatch response; false if another run is linked. */
export async function linkRun(
  sql: Sql,
  id: string,
  runId: number,
  now: string,
): Promise<boolean> {
  return (
    (await sql.run(
      'UPDATE task SET run_id = ?2, updated = ?3 WHERE id = ?1 AND (run_id IS NULL OR run_id = ?2)',
      [id, runId, now],
    )) === 1
  );
}

/** Fence a task before any run claims it; false if claimed or done. */
export async function cancelTask(
  sql: Sql,
  id: string,
  now: string,
): Promise<boolean> {
  return (
    (await sql.run(
      'UPDATE task SET void = 1, updated = ?2 WHERE id = ?1 AND claimed IS NULL AND done = 0',
      [id, now],
    )) === 1
  );
}

export interface RunIdentity {
  task: string;
  instance: string;
  runId: number;
  attempt: number;
}

/**
 * The run's claim, only in its first attempt: a re-run attempt is refused
 * before the statement, so a run executes its task once. True when claimed.
 */
export async function claimTask(
  sql: Sql,
  run: RunIdentity,
  now: string,
): Promise<boolean> {
  if (run.attempt !== 1) return false;
  return (
    (await sql.run(
      'UPDATE task SET run_id = ?2, claimed = COALESCE(claimed, ?3), updated = ?3 WHERE id = ?1 AND instance = ?4 AND done = 0 AND void = 0 AND (run_id IS NULL OR run_id = ?2)',
      [run.task, run.runId, now, run.instance],
    )) === 1
  );
}

/**
 * A step result or, with `done`, the completion; fenced by the linked,
 * claiming run. False means the run must stop.
 */
export async function writeResult(
  sql: Sql,
  run: Pick<RunIdentity, 'task' | 'runId'>,
  result: string,
  now: string,
  done = false,
): Promise<boolean> {
  return (
    (await sql.run(
      `UPDATE task SET result = ?3, updated = ?4${done ? ', done = 1' : ''} WHERE id = ?1 AND run_id = ?2 AND claimed IS NOT NULL`,
      [run.task, run.runId, result, now],
    )) === 1
  );
}

export type Status =
  | 'done'
  | 'cancelled'
  | 'running'
  | 'failed'
  | 'waiting'
  | 'failed before claim'
  | 'not started'
  | 'unconfirmed';

/** Whether the status depends on the linked run's state. */
export const needsRun = (row: TaskRow) =>
  !row.done && !row.void && row.run_id !== null;

/** The status table of §2.4, from the record and the linked run's GitHub status. */
export function taskStatus(row: TaskRow, runStatus?: string | null): Status {
  if (row.done) return 'done';
  if (row.void) return 'cancelled';
  if (row.run_id === null)
    return row.dispatch === 'refused' ? 'not started' : 'unconfirmed';
  const completed = runStatus === 'completed';
  if (row.claimed) return completed ? 'failed' : 'running';
  return completed ? 'failed before claim' : 'waiting';
}
