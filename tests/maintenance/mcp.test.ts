import test from 'node:test';
import assert from 'node:assert/strict';
import {protocolHandler} from '../../packages/shared/src/platform.ts';
import {controlServer} from '../../services/maintenance/control/src/mcp.ts';
import {CONTROL_INSTRUCTIONS} from '../../services/maintenance/control/src/guidance.ts';
import {localD1} from './d1.ts';
import {controlEnv, saveSource, SYNTHETIC_ADMISSION} from './sources.ts';
import {call, callTool, delivered} from '../shared/mcp-call.ts';
import {prepareGenesis} from './requests.ts';

const owner = 'owner@example.invalid';
const control = () => controlServer(controlEnv().env, owner, false);
test('Control sends its usage guidance on initialize and lists exactly the six tools on the baseline protocol', async () => {
  const {instructions, tools} = await delivered(control);
  assert.equal(instructions, CONTROL_INSTRUCTIONS);
  assert.match(instructions, /never create an approval/);
  assert.deepEqual(tools.map(t => t.name).sort(), [
    'control_task',
    'get_guidance',
    'get_recipe',
    'get_task',
    'request_task',
    'tidy_objects',
  ]);
  for (const t of tools)
    assert.ok(
      t.description.length > 40 && t.inputSchema.type === 'object',
      t.name,
    );
});

test('request, inspect, list and control a task through the protocol', async () => {
  const {env} = controlEnv();
  const handler = protocolHandler(
    () => controlServer(env, owner, false),
    false,
  );
  const missing = await callTool(handler, 'request_task', {
    request_key: 'p1',
    instruction: 'Prepare Genesis',
    steps: ['build'],
  });
  assert.equal(missing.data.status, 'needs_information');
  const created = await callTool(handler, 'request_task', {...prepareGenesis});
  assert.equal(created.data.status, 'created');
  assert.match(created.text, /is queued/);
  const report = await callTool(handler, 'get_task', {
    task_id: created.data.task_id,
  });
  assert.deepEqual(report.data.remaining_extent, {books: ['GEN']});
  assert.match(report.text, /not current/);
  const list = await callTool(handler, 'get_task', {});
  assert.equal(list.data.tasks[0].id, created.data.task_id);
  const stale = await callTool(handler, 'control_task', {
    task_id: created.data.task_id,
    expected_revision: 5,
    action: 'pause',
  });
  assert.equal(stale.result.isError, true);
  // Reading the task noted that no dispatch is configured, which advanced its revision.
  const read = await callTool(handler, 'get_task', {
    task_id: created.data.task_id,
  });
  const paused = await callTool(handler, 'control_task', {
    task_id: created.data.task_id,
    expected_revision: read.data.revision,
    action: 'pause',
  });
  assert.equal(paused.data.state, 'paused');
  const invalid = await call(handler, 'tools/call', {
    name: 'request_task',
    arguments: {request_key: '../x', instruction: 'x', steps: ['promote']},
  });
  assert.ok(invalid.error || invalid.result.isError);
  await handler.close();
});

test("another person or a service identity cannot read or create the owner's tasks", async () => {
  const {env} = controlEnv();
  const ownerHandler = protocolHandler(
    () => controlServer(env, owner, false),
    false,
  );
  const created = await callTool(ownerHandler, 'request_task', {
    request_key: 'r1',
    instruction: 'Roll back',
    steps: ['validate_restore'],
  });
  const other = protocolHandler(
    () => controlServer(env, 'other@example.invalid', false),
    false,
  );
  assert.equal(
    (await callTool(other, 'get_task', {task_id: created.data.task_id})).result
      .isError,
    true,
  );
  const service = protocolHandler(
    () => controlServer(env, undefined, false),
    false,
  );
  const refused = await call(service, 'tools/call', {
    name: 'get_task',
    arguments: {},
  });
  assert.ok(refused.error || refused.result.isError);
  for (const h of [ownerHandler, other, service]) await h.close();
});

test("tidy_objects cleans up on the owner's call, reports what it did, and refuses others", async () => {
  const {env} = controlEnv();
  const handler = protocolHandler(
    () => controlServer(env, owner, false),
    false,
  );
  const done = await callTool(handler, 'tidy_objects', {});
  assert.deepEqual(done.data, {
    marked: 0,
    claimed: 0,
    retired: 0,
    pending: 0,
    more: false,
  });
  assert.match(
    done.text,
    /Marked 0 unreferenced object\(s\) for retirement, claimed 0/,
  );
  const service = protocolHandler(
    () => controlServer(env, undefined, false),
    false,
  );
  const refused = await call(service, 'tools/call', {
    name: 'tidy_objects',
    arguments: {},
  });
  assert.ok(refused.error || refused.result.isError);
  for (const h of [handler, service]) await h.close();
});

function trackedControl() {
  const db = localD1();
  saveSource(db, 'text:1', 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
  const {env} = controlEnv(db);
  const handler = protocolHandler(
    () => controlServer(env, owner, false),
    false,
  );
  const reads: string[] = [];
  const prepare = db.prepare;
  db.prepare = sql => {
    reads.push(sql);
    return prepare(sql);
  };
  return {handler, reads};
}

test('completed task detail reads only saved task and jobs', async () => {
  const {handler, reads} = trackedControl();
  const created = await callTool(handler, 'request_task', {
    request_key: 'done',
    instruction: 'Withdraw text',
    steps: ['remove'],
    inputs: [{kind: 'source_revision', id: 'text:1'}],
    decision_refs: [
      {kind: 'exclusion', subject: 'text:1', ref: 'owner-decision:1'},
    ],
  });
  assert.equal(created.data.state, 'completed', created.text);
  reads.length = 0;
  const report = await callTool(handler, 'get_task', {
    task_id: created.data.task_id,
  });
  assert.equal(report.data.state, 'completed');
  assert.equal(reads.length, 2);
  assert.ok(reads.every(sql => /^SELECT/i.test(sql.trim())));
  await handler.close();
});

test('superseding and cancelling work do not run cleanup in the request', async () => {
  const {handler, reads} = trackedControl();
  const created = await callTool(handler, 'request_task', {...prepareGenesis});
  const replacement = await callTool(handler, 'request_task', {
    ...prepareGenesis,
    request_key: 'replacement',
    supersedes: created.data.task_id,
  });
  assert.deepEqual(replacement.data.superseded, [created.data.task_id]);
  const cancelled = await callTool(handler, 'control_task', {
    task_id: replacement.data.task_id,
    expected_revision: replacement.data.revision,
    action: 'cancel',
  });
  assert.equal(cancelled.data.state, 'cancelled');
  assert.equal(
    reads.some(
      sql => /\bobject\b/i.test(sql) && /^(UPDATE|DELETE)/i.test(sql.trim()),
    ),
    false,
  );
  await handler.close();
});

test('status-only and no-op requests write nothing', async () => {
  const {handler, reads} = trackedControl();
  const request = {...prepareGenesis, request_key: 'noop'};
  const created = await callTool(handler, 'request_task', request);
  assert.equal(created.data.status, 'created');
  const id = created.data.task_id;
  const paused = await callTool(handler, 'control_task', {
    task_id: id,
    expected_revision: created.data.revision,
    action: 'pause',
  });
  assert.equal(paused.data.state, 'paused');
  const writes = () =>
    reads.filter(sql => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql)).length;
  reads.length = 0;
  await callTool(handler, 'get_task', {});
  await callTool(handler, 'get_task', {task_id: id});
  await callTool(handler, 'request_task', request);
  await callTool(handler, 'control_task', {
    task_id: id,
    expected_revision: paused.data.revision,
    action: 'pause',
  });
  assert.equal(
    writes(),
    0,
    reads.filter(sql => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql)).join('\n'),
  );
  await handler.close();
});
