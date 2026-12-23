/** Task planning and the next action (Control MCP and Task Execution §2.8). */
import assert from 'node:assert/strict';
import test from 'node:test';
import {preparationSpec} from '@css/contracts/src/data/manifest.ts';
import {nextAction} from '../src/plan.ts';
import {
  claimTask,
  createTask,
  readTask,
  writeResult,
  type Sql,
  type TaskRow,
} from '../src/tasks.ts';
import {control} from './harness.ts';

const T = '2026-12-17T10:00:00Z';
const ADMISSION = 'https://private.example/1';
const input = {
  key: 'work/sources/x/inputs/a.0123456789abcdef',
  url: 'https://x.example/src-a',
  origin: 'https://x.example/src-a',
  retrieved: T,
  sha256: '0'.repeat(64),
  bytes: 1,
};

/** A manifest with the fields planning reads; by default prepared, accepted and indexed. */
function manifest(
  id: string,
  no: number,
  fields: Record<string, unknown> = {},
) {
  return {
    format: 1,
    id,
    no,
    kind: 'text',
    identity: {name: id, edition: 'e', version: 'v', scheme: 'nrsva'},
    rights: {admission: ADMISSION},
    cite: {},
    schemes: ['nrsva'],
    division: null,
    spec: preparationSpec(id, 'a'.repeat(40)),
    valuable: false,
    valuable_reason: null,
    inputs: [input],
    basis: [input],
    acceptance: {result: 'passed', date: '2026-12-17', by: 'c'},
    accepted: {
      date: '2026-12-17',
      by: 'c',
      spec: preparationSpec(id, 'a'.repeat(40)),
      basis: [input],
      prepared: null,
    },
    indexed: '2026-12-17',
    removed: null,
    changed: '2026-12-17',
    ...fields,
  };
}

const key = (id: string) => `backup/sources/${id}/manifest.json`;
const sources = (...manifests: ReturnType<typeof manifest>[]) =>
  Object.fromEntries(manifests.map(m => [key(m.id), m]));
const step = (op: string, source?: string, args: object = {}) => ({
  op,
  ...(source ? {source} : {}),
  args,
});
const count = (db: {prepare(s: string): {get(): unknown}}) =>
  (db.prepare('SELECT count(*) AS n FROM task').get() as {n: number}).n;

const fixtures = () =>
  control({
    objects: sources(
      manifest('ready', 1),
      manifest('bare', 2, {
        inputs: [],
        basis: [],
        acceptance: null,
        accepted: null,
        indexed: null,
      }),
      manifest('failed', 3, {
        acceptance: {result: 'failed', date: 'd', by: 'c'},
      }),
      manifest('gone', 4, {removed: {date: '2026-12-17', decision: ADMISSION}}),
      manifest('kept', 5, {
        valuable: true,
        valuable_reason: 'r',
        accepted: {
          date: 'd',
          by: 'c',
          spec: 's',
          basis: [input],
          prepared: 'f'.repeat(64),
        },
      }),
      manifest('changed', 6, {acceptance: null}),
      manifest('edition', 7, {replaces: 'ready'}),
    ),
  });

const NEW_PREPARED = [
  step('acquire', 'new-one'),
  step('prepare', 'new-one'),
  step('check', 'new-one'),
];

const refusals: [object[], RegExp][] = [
  [
    [step('register', 'edition', {admission: ADMISSION, replaces: 'failed'})],
    /replaces is only for a new source/,
  ],
  [
    [
      step('register', 'new-one', {admission: ADMISSION}),
      ...NEW_PREPARED,
      step('prepare', 'new-one'),
      step('register', 'new-one', {valuable: true, reason: 'r'}),
    ],
    /step 5 \(register new-one\): acceptance is not passed/,
  ],
  [
    [step('prepare', 'new-one')],
    /step 0 \(prepare new-one\): the source has no manifest/,
  ],
  [[step('register', 'new-one')], /creating the manifest needs admission/],
  [[step('register', 'gone')], /removed source again needs admission/],
  [[step('prepare', 'gone')], /the source is removed/],
  [[step('prepare', 'bare')], /no inputs; acquire first/],
  [[step('check', 'bare')], /nothing is prepared/],
  [
    [step('index', 'failed')],
    /step 0 \(index failed\): acceptance is not passed/,
  ],
  [
    [step('prepare', 'ready'), step('index', 'ready')],
    /step 1 \(index ready\): acceptance is not passed/,
  ],
  [
    [
      step('record', 'ready', {file: 'corrections', lines: [{}]}),
      step('index', 'ready'),
    ],
    /step 1 .*not passed/,
  ],
  [
    [step('restore', 'ready')],
    /valuable source with an accepted prepared copy/,
  ],
  [
    [step('restore', 'kept'), step('check', 'kept')],
    /step 1 \(check kept\): after restore, check needs force/,
  ],
  [[step('cleanup', 'ready')], /not removed; remove it first/],
  [
    [step('register', 'changed', {valuable: true, reason: 'r'})],
    /after its next check passes/,
  ],
  [
    [step('register', 'ready', {admission: ADMISSION, replaces: 'failed'})],
    /replaces is only for a new source/,
  ],
  [
    [step('register', 'new-one', {admission: ADMISSION, replaces: 'gone'})],
    /replaces: gone has no manifest or is removed/,
  ],
  [
    [step('scheme', undefined, {scheme: 'm', from: 'nope'})],
    /from: nope has no manifest/,
  ],
  [
    [step('index', 'ready'), step('division', undefined, {division: 'd'})],
    /step 0 \(index ready\): index comes after every division and scheme step/,
  ],
];

test('each prerequisite refuses the step at its place', async () => {
  const c = await fixtures();
  for (const [steps, message] of refusals) {
    const refused = await c.call('plan_task', {note: 'n', steps});
    assert.equal(
      refused.code,
      'prerequisite',
      JSON.stringify([steps, refused]),
    );
    assert.match(refused.message as string, message);
  }
  assert.equal(count(c.db), 0, 'planning writes nothing');
});

const plans: object[][] = [
  [
    step('register', 'new-one', {
      admission: ADMISSION,
      valuable: true,
      reason: 'r',
    }),
    ...NEW_PREPARED,
    step('restore', 'new-one'),
    step('check', 'new-one', {force: true}),
  ],
  [
    step('register', 'new-one', {admission: ADMISSION}),
    ...NEW_PREPARED,
    step('register', 'new-one', {valuable: true, reason: 'r'}),
    step('restore', 'new-one'),
  ],
  [step('register', 'edition', {admission: ADMISSION, replaces: 'ready'})],
  [
    step('register', 'new-one', {admission: ADMISSION}),
    step('acquire', 'new-one'),
    step('prepare', 'new-one'),
    step('check', 'new-one'),
    step('index', 'new-one'),
  ],
  [
    step('acquire', 'bare'),
    step('prepare', 'bare'),
    step('check', 'bare'),
    step('index', 'bare'),
  ],
  [
    step('acquire', 'ready', {fresh: true}),
    step('prepare', 'ready'),
    step('check', 'ready'),
    step('index', 'ready'),
  ],
  [step('index', 'ready', {force: true})],
  [
    step('restore', 'kept'),
    step('check', 'kept', {force: true}),
    step('index', 'kept'),
  ],
  [step('register', 'gone', {admission: ADMISSION}), step('prepare', 'gone')],
  [step('remove', 'ready', {decision: ADMISSION}), step('cleanup', 'ready')],
  [step('cleanup', 'gone')],
  [step('register', 'new-one', {admission: ADMISSION, replaces: 'ready'})],
  [
    step('record', 'ready', {file: 'word-spans', lines: [{}]}),
    step('index', 'ready'),
  ],
];

test('a valid order plans and planning writes nothing', async () => {
  const c = await fixtures();
  for (const steps of plans) {
    const planned = await c.call('plan_task', {note: 'n', steps});
    assert.equal(planned.isError, false, JSON.stringify([steps, planned]));
    assert.match(planned.plan as string, /^[0-9a-f]{12}$/);
  }
  assert.equal(count(c.db), 0, 'planning writes nothing');
  assert.equal(c.github.dispatched.length, 0);
});

test('a task overlapping an unfinished task is refused until that task is done', async () => {
  const c = await control({
    objects: sources(manifest('src-a', 1), manifest('src-b', 2)),
  });
  const first = await c.call('start_task', {
    note: 'n',
    steps: [step('check', 'src-a', {force: true})],
  });
  assert.equal(first.status, 'waiting');
  c.github.runs.set(101, {status: 'queued'});
  const busy = await c.call('plan_task', {
    note: 'n',
    steps: [step('index', 'src-a')],
  });
  assert.equal(busy.code, 'busy');
  assert.match(
    busy.message as string,
    new RegExp(`task ${String(first.task)} is waiting and also names src-a`),
  );
  const structure = await c.call('plan_task', {
    note: 'n',
    steps: [step('division', undefined, {division: 'd'})],
  });
  assert.equal(
    structure.code,
    'busy',
    'a structure change waits for any unfinished task',
  );
  assert.equal(
    (await c.call('plan_task', {note: 'n', steps: [step('index', 'src-b')]}))
      .isError,
    false,
  );
  assert.equal(
    (await c.call('plan_task', {note: 'n', steps: []})).isError,
    false,
  );

  c.github.dispatch = 'network';
  const lost = await c.call('start_task', {
    note: 'n',
    steps: [step('index', 'src-b')],
  });
  assert.equal(lost.status, 'unconfirmed');
  assert.match(
    (await c.call('plan_task', {note: 'n', steps: [step('index', 'src-b')]}))
      .message as string,
    /is unconfirmed .*, or cancel it$/,
  );

  await claimTask(
    c.sql,
    {task: first.task as string, instance: 'test', runId: 101, attempt: 1},
    T,
  );
  await writeResult(
    c.sql,
    {task: first.task as string, runId: 101},
    '{"steps":[]}',
    T,
    true,
  );
  await c.call('cancel_task', {task: lost.task});
  assert.equal(
    (await c.call('plan_task', {note: 'n', steps: [step('index', 'src-a')]}))
      .isError,
    false,
  );

  c.db
    .prepare(
      "INSERT INTO task (id, instance, note, steps, created, cutoff, updated) VALUES ('t-old', 'test', 'n', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
    )
    .run(JSON.stringify([step('index', 'src-a')]));
  assert.equal(
    (await c.call('plan_task', {note: 'n', steps: [step('index', 'src-a')]}))
      .isError,
    false,
    'a task older than the queue window is not unfinished',
  );
});

test('a legacy passed manifest cannot plan a check or explicit or derived indexing', async () => {
  const c = await control({
    objects: sources(
      manifest('legacy', 1, {
        division: 'test',
        spec: `preparation/sources/legacy@${'a'.repeat(40)}`,
      }),
    ),
  });
  for (const op of ['check', 'index'])
    assert.equal(
      (await c.call('plan_task', {note: 'n', steps: [step(op, 'legacy')]}))
        .code,
      'prerequisite',
    );
  const structure = step('division', undefined, {
    division: 'test',
    units: [],
    scheme: 'nrsva',
    basis: 'synthetic',
    books: ['Gen'],
  });
  const result = await c.call('plan_task', {note: 'n', steps: [structure]});
  assert.deepEqual(result.derived, []);
  assert.deepEqual(result.steps, [structure]);
});

test('a structure change appends one index per affected available source', async () => {
  const objects = sources(
    manifest('src-a', 3, {division: 'd'}),
    manifest('src-b', 1, {division: 'd'}),
    manifest('unindexed', 2, {division: 'd', indexed: null}),
    manifest('removed', 4, {division: 'd', removed: {date: 'x'}}),
    manifest('other', 5, {division: 'e', schemes: ['nrsva', 'm']}),
  );
  const c = await control({objects});
  const units = {
    division: 'd',
    units: [],
    scheme: 'nrsva',
    basis: 'x',
    books: ['Gen'],
  };
  const planned = await c.call('plan_task', {
    note: 'n',
    steps: [step('division', undefined, units)],
  });
  assert.deepEqual(planned.steps, [
    step('division', undefined, units),
    step('index', 'src-b'),
    step('index', 'src-a'),
  ]);
  assert.deepEqual(planned.derived, [
    {step: 1, reason: 'affected by division d'},
    {step: 2, reason: 'affected by division d'},
  ]);
  const own = await c.call('plan_task', {
    note: 'n',
    steps: [step('division', undefined, units), step('index', 'src-a')],
  });
  assert.deepEqual(
    (own.steps as {source?: string}[]).map(s => s.source),
    [undefined, 'src-a', 'src-b'],
  );
  const file = await c.call('plan_task', {
    note: 'n',
    steps: [
      step('division', undefined, {...units, units: undefined, file: true}),
    ],
  });
  assert.deepEqual(file.derived, planned.derived);
  const reload = await c.call('plan_task', {
    note: 'n',
    steps: [step('division', undefined, {division: 'd'})],
  });
  assert.deepEqual(
    reload.derived,
    [],
    'a reload of stored units makes nothing absent',
  );
  const scheme = await c.call('plan_task', {
    note: 'n',
    steps: [step('scheme', undefined, {scheme: 'm', set: [{}]})],
  });
  assert.deepEqual(scheme.derived, [{step: 1, reason: 'affected by scheme m'}]);

  const started = await c.call('start_task', {
    note: 'n',
    steps: [step('division', undefined, units)],
  });
  const row = (await readTask(c.sql, started.task as string))!;
  assert.deepEqual(
    JSON.parse(row.steps),
    planned.steps,
    'the planned steps are stored',
  );
});

test('reissues inherits the cutoff and is refused for unfinished, done or missing tasks', async () => {
  const c = await control({objects: sources(manifest('src-a', 1))});
  const insert = (id: string, fields: string) =>
    c.db
      .prepare(
        `INSERT INTO task (id, instance, note, steps, created, cutoff, updated${fields ? ', ' + fields.split('=')[0] : ''}) VALUES (?, 'test', 'n', '[]', ?, '2026-12-01T00:00:00Z', ?${fields ? ', ' + fields.split('=')[1] : ''})`,
      )
      .run(id, new Date().toISOString(), T);
  insert('t-refused', "dispatch='refused'");
  insert('t-done', 'done=1');
  insert('t-unconfirmed', '');
  const planned = await c.call('plan_task', {
    note: 'n',
    steps: [step('index', 'src-a')],
    reissues: 't-refused',
  });
  assert.deepEqual(
    [planned.reissues, planned.cutoff],
    ['t-refused', '2026-12-01T00:00:00Z'],
  );
  assert.match(
    (await c.call('plan_task', {note: 'n', steps: [], reissues: 't-done'}))
      .message as string,
    /is done; it is done/,
  );
  assert.match(
    (
      await c.call('plan_task', {
        note: 'n',
        steps: [],
        reissues: 't-unconfirmed',
      })
    ).message as string,
    /is unconfirmed; wait for it or cancel it first/,
  );
  assert.equal(
    (await c.call('plan_task', {note: 'n', steps: [], reissues: 't-none'}))
      .code,
    'not_found',
  );
  const started = await c.call('start_task', {
    note: 'n',
    steps: [step('index', 'src-a')],
    reissues: 't-refused',
  });
  assert.equal(
    (await readTask(c.sql, started.task as string))!.cutoff,
    '2026-12-01T00:00:00Z',
  );
});

test('start_task starts only the plan shown: a changed state or another plan is refused', async () => {
  const objects: Record<string, unknown> = sources(manifest('src-a', 1));
  const c = await control({objects});
  const task = {note: 'n', steps: [step('index', 'src-a')]};
  const {plan} = await c.call('plan_task', task);
  assert.equal(
    (await c.call('plan_task', task)).plan,
    plan,
    'the hash is stable',
  );
  assert.notEqual((await c.call('plan_task', {...task, note: 'm'})).plan, plan);
  objects[key('src-a')] = manifest('src-a', 1, {
    changed: '2026-12-18',
    acceptance: {result: 'passed', date: '2026-12-18', by: 'd'},
    indexed: null,
  });
  const stale = await c.call('start_task', {...task, plan});
  assert.equal(stale.code, 'plan');
  assert.match(stale.message as string, /call `plan_task` again/);
  assert.equal((await c.call('start_task', {...task, plan: 'x'})).code, 'plan');
  const shown = (await c.call('plan_task', task)).plan;
  objects[key('src-a')] = manifest('src-a', 1, {
    changed: '2026-12-18',
    acceptance: {result: 'passed', date: '2026-12-18', by: 'd'},
    indexed: null,
    identity: {name: 'src-a', edition: 'e', version: 'v2', scheme: 'nrsva'},
    inputs: [{...input, sha256: '1'.repeat(64)}],
  });
  assert.equal(
    (await c.call('start_task', {...task, plan: shown})).code,
    'plan',
    'a new revision with the same state shape needs a new plan',
  );
  assert.equal((await c.call('start_task', task)).code, undefined);
  objects[key('src-a')] = manifest('src-a', 1, {acceptance: null});
  assert.equal(
    (
      await c.call('start_task', {
        note: 'n',
        steps: [step('index', 'src-b')],
        plan,
      })
    ).code,
    'prerequisite',
  );
  assert.equal(
    c.github.dispatched.length,
    1,
    'only the confirmed plan was dispatched',
  );
});

const row = (fields: Partial<TaskRow>): TaskRow => ({
  id: 't-1',
  instance: 'test',
  note: 'n',
  steps: JSON.stringify([
    step('prepare', 'src-a'),
    step('check', 'src-a'),
    step('index', 'src-a'),
  ]),
  created: T,
  cutoff: T,
  dispatch: 'ok',
  run_id: 1,
  claimed: T,
  result: null,
  done: 0,
  void: 0,
  updated: '2026-12-17T21:30:00Z',
  ...fields,
});

test('next gives the action for each status and the remaining steps from the failed one', async () => {
  const failedAt = (i: number, code: string) =>
    JSON.stringify({
      commit: 'c',
      started: T,
      steps: [...Array(i).keys()]
        .map(j => ({i: j, op: 'x', outcome: 'ok'}))
        .concat([{i, op: 'x', outcome: 'failed'}]),
      error: {step: i, code, message: 'm'},
    });
  assert.deepEqual(nextAction(row({}), 'waiting'), {action: 'wait'});
  assert.deepEqual(nextAction(row({}), 'running'), {action: 'wait'});
  assert.deepEqual(nextAction(row({done: 1}), 'done'), {action: 'none'});
  assert.deepEqual(nextAction(row({void: 1}), 'cancelled'), {action: 'none'});
  assert.deepEqual(nextAction(row({result: failedAt(1, 'check')}), 'failed'), {
    action: 'reissue',
    reissue: {
      note: 'n',
      steps: [step('check', 'src-a'), step('index', 'src-a')],
      reissues: 't-1',
    },
    code: 'check',
  });
  assert.deepEqual(nextAction(row({result: failedAt(2, 'limit')}), 'failed'), {
    action: 'reissue',
    reissue: {note: 'n', steps: [step('index', 'src-a')], reissues: 't-1'},
    code: 'limit',
    not_before: '2026-12-18T00:00:00Z',
  });
  const all = JSON.parse(row({}).steps) as unknown[];
  assert.deepEqual(nextAction(row({claimed: null}), 'failed before claim'), {
    action: 'reissue',
    reissue: {note: 'n', steps: all, reissues: 't-1'},
  });
  assert.deepEqual(
    nextAction(row({run_id: null, dispatch: null}), 'unconfirmed'),
    {
      action: 'wait or cancel',
      reissue: {note: 'n', steps: all, reissues: 't-1'},
    },
  );
  const ok = JSON.stringify({
    commit: 'c',
    started: T,
    steps: [0, 1, 2].map(i => ({i, op: 'x', outcome: 'ok'})),
  });
  assert.deepEqual(
    nextAction(row({result: ok}), 'failed'),
    {action: 'none'},
    'every step completed',
  );

  const c = await control();
  c.github.dispatch = {status: 422};
  const refused = await c.call('start_task', {note: 'n', steps: []});
  const status = await c.call('task_status', {task: refused.task});
  assert.deepEqual(
    [status.status, status.next],
    ['not started', {action: 'none'}],
    'no steps remain',
  );
});

/** A Control whose next admission first runs `inject`, as if another start won the race. */
async function racing() {
  const race = {inject: undefined as ((sql: Sql) => Promise<void>) | undefined};
  const wrapSql = (sql: Sql): Sql => ({
    all: (text, params) => sql.all(text, params),
    async run(text, params) {
      if (
        race.inject &&
        text.startsWith('INSERT INTO task') &&
        text.includes('NOT EXISTS')
      ) {
        const once = race.inject;
        race.inject = undefined;
        await once(sql);
      }
      return sql.run(text, params);
    },
  });
  const c = await control({
    objects: sources(manifest('src-a', 1), manifest('src-b', 2)),
    wrapSql,
  });
  return {c, race};
}

const other = (id: string, steps: object[]) => async (sql: Sql) =>
  createTask(sql, {
    id,
    instance: 'test',
    note: 'n',
    steps: JSON.stringify(steps),
    created: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    cutoff: T,
  });

test('admission is atomic: a task admitted while another was planned refuses it, finished or not', async () => {
  const {c, race} = await racing();
  race.inject = other('t-structure', [
    step('division', undefined, {division: 'd'}),
  ]);
  const raced = await c.call('start_task', {
    note: 'n',
    steps: [step('index', 'src-a')],
  });
  assert.equal(raced.code, 'plan');
  assert.match(raced.message as string, /started while this one was planned/);
  assert.equal(
    c.github.dispatched.length,
    0,
    'nothing dispatched on contention',
  );
  c.github.runs.set(101, {status: 'queued'});
  assert.equal(
    (await c.call('plan_task', {note: 'n', steps: [step('index', 'src-a')]}))
      .code,
    'busy',
    'the replan sees the structure task',
  );
  c.db
    .prepare("UPDATE task SET dispatch = 'refused' WHERE id = 't-structure'")
    .run();

  race.inject = async sql => {
    await other('t-finished', [step('index', 'src-a')])(sql);
    await sql.run("UPDATE task SET done = 1 WHERE id = 't-finished'", []);
  };
  const overtaken = await c.call('start_task', {
    note: 'n',
    steps: [step('index', 'src-a')],
  });
  assert.equal(
    overtaken.code,
    'plan',
    'a task admitted and finished meanwhile still refuses the start',
  );
  assert.equal(c.github.dispatched.length, 0);
});

test('of two concurrent overlapping starts one is admitted; a later task without overlap is admitted', async () => {
  const {c} = await racing();
  c.github.runs.set(101, {status: 'queued'});
  const both = await Promise.all(
    [0, 1].map(() =>
      c.call('start_task', {note: 'n', steps: [step('index', 'src-a')]}),
    ),
  );
  assert.equal(
    both.filter(r => typeof r.task === 'string').length,
    1,
    'one of two overlapping starts',
  );
  assert.ok(['busy', 'plan'].includes(String(both.find(r => r.isError)?.code)));

  const separate = await c.call('start_task', {
    note: 'n',
    steps: [step('index', 'src-b')],
  });
  assert.equal(
    separate.isError,
    false,
    'a later task without overlap is admitted',
  );
  assert.equal(c.github.dispatched.length, 2);
});
