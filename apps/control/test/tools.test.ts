import test from 'node:test';
import assert from 'node:assert/strict';
import {claimTask, readTask, writeResult} from '../src/tasks.ts';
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

test('initialize and the guidance tool deliver the bytes of the guidance file', async () => {
  const c = await control();
  const init = await c.rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 'test', version: '1'},
  });
  const result = JSON.parse(init.body.split('data: ')[1]).result;
  assert.equal(result.instructions, guidance);
  assert.equal((await c.call('guidance')).guidance, guidance);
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
    (await ahead.call('start_task', {note: 'n', steps: []})).code,
    'incompatible',
  );
  assert.equal(
    (await ahead.call('cancel_task', {task: 't-1'})).code,
    'incompatible',
  );
  assert.equal((await ahead.call('operations')).isError, false);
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
