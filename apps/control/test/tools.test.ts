import test from 'node:test';
import assert from 'node:assert/strict';
import {claimTask, readTask, writeResult} from '../src/tasks.ts';
import {guidanceCode} from '@css/platform/src/index.ts';
import {INSTRUCTIONS, controlCode} from '../src/tools.ts';
import {assertion, control, guidance} from './harness.ts';

const T = '2026-12-17T10:00:00Z';

test('only the owner calls tools; the check identity reaches connection methods; other paths are 404', async () => {
  const c = await control();
  const check = await assertion({common_name: 'check.access'});
  const list = await c.rpc('tools/list', {}, check);
  assert.equal(list.status, 200);
  for (const name of [
    'guidance',
    'operations',
    'start_task',
    'task_status',
    'cancel_task',
    'source_status',
  ])
    assert.match(list.body, new RegExp(`"name":"${name}"`));
  const refused = JSON.parse(
    (await c.rpc('tools/call', {name: 'guidance'}, check)).body,
  );
  assert.equal(refused.error.code, -32001);
  assert.equal((await c.rpc('tools/list', {}, 'not-a-jwt')).status, 403);
  assert.equal(
    (
      await c.rpc(
        'tools/list',
        {},
        await assertion({common_name: 'other.access'}),
      )
    ).status,
    403,
  );
  const other = await c.worker.fetch(
    new Request('https://control.example.invalid/'),
    c.env,
  );
  assert.equal(other.status, 404);
});

test('initialize sends the pointer; guidance returns the file with its code last', async () => {
  const c = await control();
  const init = await c.rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 'test', version: '1'},
  });
  const result = JSON.parse(init.body.split('data: ')[1]).result;
  assert.equal(result.instructions, INSTRUCTIONS);
  const code = await guidanceCode('maintenance', guidance);
  assert.equal(await controlCode(guidance), code);
  assert.match(code, /^[0-9a-f]{12}$/);
  const text = (await c.call('guidance')).guidance as string;
  assert.ok(text.startsWith(guidance.trimEnd()));
  assert.ok(text.endsWith(`code: \`${code}\`\n`));
  assert.equal(text.indexOf(code), text.lastIndexOf(code));
  assert.notEqual(await controlCode(guidance + ' '), code);
});

test('start_task and cancel_task refuse a missing or wrong code before any read or dispatch', async () => {
  const c = await control();
  const code = await controlCode(guidance);
  for (const [name, args] of [
    ['start_task', {note: 'n', steps: []}],
    ['cancel_task', {task: 't-20261217-00000000'}],
  ] as const)
    // `code: undefined` is sent without a code: the harness adds none when `code` is given.
    for (const wrong of [
      {code: undefined},
      {code: 'x'},
      {code: code.toUpperCase()},
    ]) {
      const refused = await c.call(name, {...args, ...wrong});
      assert.equal(refused.isError, true);
      assert.equal(
        refused.code,
        'guidance',
        `${name} ${JSON.stringify(wrong)}`,
      );
      assert.match(refused.message as string, /Call `guidance`/);
      assert.ok(!(refused.message as string).includes(code));
    }
  assert.equal(c.github.dispatched.length, 0, 'nothing dispatched');
  assert.equal(
    (c.db.prepare('SELECT count(*) AS n FROM task').get() as {n: number}).n,
    0,
    'nothing recorded',
  );
  for (const name of ['operations', 'task_status', 'source_status', 'guidance'])
    assert.notEqual((await c.call(name)).code, 'guidance', name);
  const started = await c.call('start_task', {note: 'n', steps: [], code});
  assert.equal(started.isError, false);
});

test('a started task is dispatched once, linked and followed through its states without status writes', async () => {
  const c = await control();
  const started = await c.call('start_task', {
    note: 'construction check',
    steps: [],
  });
  assert.deepEqual(c.github.dispatched, [
    {instance: 'test', task_id: started.task},
  ]);
  assert.equal(started.run_id, 101);
  assert.equal(started.status, 'waiting');
  const id = started.task as string;
  const status = async () => {
    const before = JSON.stringify(await readTask(c.sql, id));
    const s = await c.call('task_status', {task: id});
    assert.equal(
      JSON.stringify(await readTask(c.sql, id)),
      before,
      'status reads change nothing',
    );
    return s;
  };
  c.github.runs.set(101, {status: 'queued'});
  assert.equal((await status()).status, 'waiting');
  await claimTask(
    c.sql,
    {task: id, instance: 'test', runId: 101, attempt: 1},
    T,
  );
  c.github.runs.set(101, {status: 'in_progress'});
  assert.equal((await status()).status, 'running');
  c.github.runs.set(101, {status: 'completed', conclusion: 'failure'});
  await writeResult(
    c.sql,
    {task: id, runId: 101},
    JSON.stringify({
      commit: 'c',
      started: T,
      steps: [],
      error: {step: 0, code: 'internal', message: 'm'},
    }),
    T,
  );
  const failed = await status();
  assert.equal(failed.status, 'failed');
  assert.equal(
    (failed.result as {error: {code: string}}).error.code,
    'internal',
  );
  await writeResult(c.sql, {task: id, runId: 101}, '{}', T, true);
  c.github.runs.set(101, {status: 'completed', conclusion: 'cancelled'});
  assert.equal(
    (await status()).status,
    'done',
    'done whatever the run later reports',
  );
  const listed = await c.call('task_status');
  assert.deepEqual(
    (listed.tasks as {task: string; status: string}[]).map(t => [
      t.task,
      t.status,
    ]),
    [[id, 'done']],
  );
  assert.ok(
    c.logs.every(line => !JSON.stringify(line).includes('construction check')),
    'logs carry no note',
  );
});

test('dispatch refusal, lost responses and runs that end before their claim are reported truthfully', async () => {
  const c = await control();
  c.github.dispatch = {status: 422};
  const refused = await c.call('start_task', {note: 'n', steps: []});
  assert.deepEqual(
    [refused.status, refused.run_id, refused.reason],
    ['not started', null, 'dispatch refused (HTTP 422)'],
  );
  c.github.dispatch = 'network';
  const lost = await c.call('start_task', {note: 'n', steps: []});
  assert.equal(lost.status, 'unconfirmed');
  assert.equal(c.github.dispatched.length, 2, 'never dispatched twice');
  await claimTask(
    c.sql,
    {task: lost.task as string, instance: 'test', runId: 300, attempt: 1},
    T,
  );
  c.github.runs.set(300, {status: 'in_progress'});
  assert.equal(
    (await c.call('task_status', {task: lost.task})).status,
    'running',
    'linked by its claim',
  );
  c.github.dispatch = {status: 200, runId: 400};
  const early = await c.call('start_task', {note: 'n', steps: []});
  c.github.runs.set(400, {status: 'completed', conclusion: 'failure'});
  const before = await c.call('task_status', {task: early.task});
  assert.equal(before.status, 'failed before claim');
  assert.equal((before.run as {conclusion: string}).conclusion, 'failure');
});

test('cancellation fences unclaimed tasks, repeats the run cancellation and refuses claimed tasks', async () => {
  const c = await control();
  const {task} = await c.call('start_task', {note: 'n', steps: []});
  c.github.runs.set(101, {status: 'queued'});
  c.github.cancelStatus = 500;
  assert.equal((await c.call('cancel_task', {task})).status, 'cancelled');
  const shown = await c.call('task_status', {task});
  assert.equal(shown.status, 'cancelled');
  assert.equal((shown.run as {status: string}).status, 'queued');
  c.github.cancelStatus = 202;
  assert.equal((await c.call('cancel_task', {task})).status, 'cancelled');
  assert.deepEqual(c.github.cancelled, [101, 101]);
  assert.equal(
    await claimTask(
      c.sql,
      {task: task as string, instance: 'test', runId: 101, attempt: 1},
      T,
    ),
    false,
  );

  c.github.dispatch = {status: 200, runId: 102};
  const claimed = await c.call('start_task', {note: 'n', steps: []});
  await claimTask(
    c.sql,
    {task: claimed.task as string, instance: 'test', runId: 102, attempt: 1},
    T,
  );
  assert.equal(
    (await c.call('cancel_task', {task: claimed.task})).code,
    'running',
  );
  assert.equal(
    (await c.call('cancel_task', {task: 't-20261217-00000000'})).code,
    'not_found',
  );
});

test('invalid input, a missing App key and a differing control head fail before any task is written', async () => {
  const c = await control();
  const invalid = await c.call('start_task', {
    note: 'n',
    steps: [{op: 'check', source: 'heb-ot', args: {forced: true}}],
  });
  assert.deepEqual([invalid.isError, invalid.code], [true, 'invalid_input']);
  assert.equal(
    (
      await c.call('start_task', {
        note: 'n',
        steps: [],
        cutoff: '2999-01-01T00:00:00Z',
      })
    ).code,
    'invalid_input',
    'the cutoff comes from reissues, never from the host',
  );
  assert.equal(
    (await c.call('task_status', {task: '../x'})).code,
    'invalid_input',
  );
  assert.equal(
    (await c.call('start_task', {note: 'n', steps: [], cuttoff: T})).code,
    'invalid_input',
    'an unknown field is refused, not dropped',
  );

  const keyless = await control({key: null});
  assert.equal(
    (await keyless.call('start_task', {note: 'n', steps: []})).code,
    'configuration',
  );
  assert.equal(
    (await keyless.call('cancel_task', {task: 't-1'})).code,
    'configuration',
  );
  assert.deepEqual((await keyless.call('task_status')).tasks, []);
  const badKey = await control({key: 'not a key'});
  assert.equal(
    (await badKey.call('start_task', {note: 'n', steps: []})).code,
    'configuration',
  );

  const ahead = await control({head: '0002_later.sql'});
  assert.equal(
    (await ahead.call('plan_task', {note: 'n', steps: []})).code,
    'incompatible',
  );
  assert.equal(
    (await ahead.call('start_task', {note: 'n', steps: [], plan: 'x'})).code,
    'incompatible',
  );
  assert.equal(
    (await ahead.call('cancel_task', {task: 't-1'})).code,
    'incompatible',
  );
  assert.equal(
    (await ahead.call('task_status', {task: 't-1'})).code,
    'incompatible',
  );
  assert.equal((await ahead.call('task_status')).code, 'incompatible');
  for (const name of ['guidance', 'operations', 'source_status'])
    assert.equal((await ahead.call(name)).isError, false, name);
  for (const db of [c.db, keyless.db, badKey.db, ahead.db])
    assert.equal(
      (db.prepare('SELECT count(*) AS n FROM task').get() as {n: number}).n,
      0,
    );
});

test('source status reads manifests: one source, the list and an empty instance', async () => {
  const manifest = {
    format: 1,
    id: 'heb-ot',
    no: 3,
    kind: 'text',
    identity: {
      name: 'Hebrew',
      edition: 'e',
      version: 'v',
      scheme: 'heb-mt',
      origin: 'https://x.example',
    },
    rights: {admission: 'https://private.example/1'},
    cite: {},
    schemes: ['heb-mt'],
    division: null,
    spec: 's',
    valuable: false,
    valuable_reason: null,
    inputs: [
      {
        key: 'work/sources/heb-ot/inputs/text.zip.0123456789abcdef',
        url: 'https://x.example/t.zip',
        origin: 'https://x.example/t.zip',
        retrieved: T,
        sha256: '0'.repeat(64),
        bytes: 10,
      },
    ],
    basis: [],
    acceptance: {result: 'passed', date: '2026-12-17', by: 'c'},
    accepted: null,
    indexed: '2026-12-17',
    removed: null,
    changed: '2026-12-17',
  };
  const c = await control({
    objects: {
      'backup/sources/heb-ot/manifest.json': manifest,
      'backup/schemes/heb-mt/scheme.json': {},
    },
  });
  const one = await c.call('source_status', {source: 'heb-ot'});
  assert.deepEqual(
    [one.acceptance, one.indexed, one.removed, one.inputs],
    [
      manifest.acceptance,
      '2026-12-17',
      null,
      [
        {
          name: 'text.zip',
          url: 'https://x.example/t.zip',
          retrieved: T,
          bytes: 10,
        },
      ],
    ],
  );
  assert.equal('rights' in one, false, 'the admission link is not reported');
  const {isError, ...view} = one;
  assert.equal(isError, false);
  assert.deepEqual((await c.call('source_status')).sources, [view]);
  assert.equal(
    (await c.call('source_status', {source: 'none-such'})).code,
    'not_found',
  );
  assert.deepEqual((await (await control()).call('source_status')).sources, []);
});

test("a status read during the run's completion reports the fresh record, never a stale failure", async () => {
  const c = await control();
  const complete = (id: string, runId: number) => async () => {
    await claimTask(c.sql, {task: id, instance: 'test', runId, attempt: 1}, T);
    await writeResult(c.sql, {task: id, runId}, '{"steps":[{"i":0}]}', T, true);
    c.github.onRunRead = undefined;
  };
  const waiting = await c.call('start_task', {note: 'n', steps: []});
  c.github.runs.set(101, {status: 'completed', conclusion: 'success'});
  c.github.onRunRead = complete(waiting.task as string, 101);
  const one = await c.call('task_status', {task: waiting.task});
  assert.equal(
    one.status,
    'done',
    'claimed and completed while the run was read',
  );
  assert.deepEqual(one.result, {steps: [{i: 0}]});

  c.github.dispatch = {status: 200, runId: 102};
  const listed = await c.call('start_task', {note: 'n', steps: []});
  c.github.runs.set(102, {status: 'completed', conclusion: 'success'});
  c.github.onRunRead = complete(listed.task as string, 102);
  const tasks = (await c.call('task_status')).tasks as {
    task: string;
    status: string;
  }[];
  assert.equal(tasks.find(t => t.task === listed.task)!.status, 'done');
});

test('an unconfirmed task is cancelled and reissued: the late run cannot claim, the new task claims once', async () => {
  const c = await control();
  c.github.dispatch = 'network';
  const lost = (await c.call('start_task', {note: 'n', steps: []}))
    .task as string;
  assert.equal((await c.call('cancel_task', {task: lost})).status, 'cancelled');
  assert.equal(
    await claimTask(
      c.sql,
      {task: lost, instance: 'test', runId: 500, attempt: 1},
      T,
    ),
    false,
  );
  c.github.dispatch = {status: 200, runId: 501};
  const reissued = await c.call('start_task', {
    note: 'n',
    steps: [],
    reissues: lost,
  });
  const id = reissued.task as string;
  assert.equal(
    (await readTask(c.sql, id))!.cutoff,
    (await readTask(c.sql, lost))!.cutoff,
    'the reissue keeps the original cutoff',
  );
  assert.ok(
    await claimTask(
      c.sql,
      {task: id, instance: 'test', runId: 501, attempt: 1},
      T,
    ),
  );
  assert.equal(
    await claimTask(
      c.sql,
      {task: id, instance: 'test', runId: 500, attempt: 1},
      T,
    ),
    false,
  );
  assert.equal((await readTask(c.sql, lost))!.claimed, null);
});

test('diagnostics keep safe outcomes and statuses and never carry provider or argument text', async () => {
  const secret = 'SECRET-VALUE-123';
  let failRecord = false;
  let failHead = false;
  const c = await control({
    wrapSql: sql => ({
      run: (text, params) => {
        if (failRecord && text.startsWith('UPDATE task SET dispatch'))
          throw new Error(`D1_ERROR: failed near ${secret}`);
        return sql.run(text, params);
      },
      all: (text, params) => {
        if (failHead && text.startsWith('SELECT max(name)'))
          throw new Error(`connection to ${secret} lost`);
        return sql.all(text, params);
      },
    }),
  });
  c.github.dispatch = {status: 422};
  await c.call('start_task', {note: 'n', steps: []});
  assert.ok(
    c.logs.some(
      l =>
        l.operation === 'dispatch' &&
        l.outcome === 'refused' &&
        l.status === 422,
    ),
  );
  assert.ok(
    c.logs.some(
      l => l.tool === 'start_task' && l.task_status === 'not started',
    ),
  );

  c.github.dispatch = {status: 200, runId: 101};
  const {task} = await c.call('start_task', {note: 'n', steps: []});
  c.github.runs.set(101, {status: 'queued'});
  c.github.cancelStatus = 409;
  assert.equal(
    (await c.call('cancel_task', {task})).run_cancel,
    'refused (HTTP 409)',
  );
  assert.ok(
    c.logs.some(
      l =>
        l.operation === 'run cancel' &&
        l.outcome === 'refused' &&
        l.status === 409,
    ),
  );

  await c.call('start_task', {
    note: 'n',
    steps: [{op: 'check', source: 'heb-ot', args: {[secret]: 1}}],
  });
  failRecord = true;
  const unrecorded = await c.call('start_task', {note: 'n', steps: []});
  assert.equal(unrecorded.code, 'provider');
  assert.match(
    unrecorded.message as string,
    /^task t-\d{8}-[0-9a-f]{8}: dispatch ok, but recording it failed \(D1_ERROR\)/,
  );
  failHead = true;
  const generic = await c.call('task_status');
  assert.deepEqual(
    [generic.code, generic.message],
    ['provider', 'provider error (Error)'],
  );
  for (const text of [
    JSON.stringify(c.logs),
    JSON.stringify(unrecorded),
    JSON.stringify(generic),
  ])
    assert.ok(!text.includes(secret), 'no provider or argument text');
});
