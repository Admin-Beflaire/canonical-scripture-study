import test from 'node:test';
import assert from 'node:assert/strict';
import {protocolHandler} from '../../packages/shared/src/platform.ts';
import {controlServer} from '../../services/maintenance/control/src/mcp.ts';
import {CONTROL_INSTRUCTIONS} from '../../services/maintenance/control/src/guidance.ts';
import {localD1} from './d1.ts';
import {call, callTool, delivered} from '../shared/mcp-call.ts';
import {prepareGenesis} from './requests.ts';

const owner = 'owner@example.invalid';
const control = () => controlServer(localD1(), owner, false);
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
    'tidy_releases',
  ]);
  for (const t of tools)
    assert.ok(
      t.description.length > 40 && t.inputSchema.type === 'object',
      t.name,
    );
});

test('request, inspect, list and control a task through the protocol', async () => {
  const db = localD1();
  const handler = protocolHandler(() => controlServer(db, owner, false), false);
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
  const db = localD1();
  const ownerHandler = protocolHandler(
    () => controlServer(db, owner, false),
    false,
  );
  const created = await callTool(ownerHandler, 'request_task', {
    request_key: 'r1',
    instruction: 'Roll back',
    steps: ['rollback'],
  });
  const other = protocolHandler(
    () => controlServer(db, 'other@example.invalid', false),
    false,
  );
  assert.equal(
    (await callTool(other, 'get_task', {task_id: created.data.task_id})).result
      .isError,
    true,
  );
  const service = protocolHandler(
    () => controlServer(db, undefined, false),
    false,
  );
  const refused = await call(service, 'tools/call', {
    name: 'get_task',
    arguments: {},
  });
  assert.ok(refused.error || refused.result.isError);
  for (const h of [ownerHandler, other, service]) await h.close();
});

test("tidy_releases cleans up on the owner's call, reports when more remains, and refuses others", async () => {
  const db = localD1();
  const objects = {
    async list() {
      return {objects: []};
    },
    async remove() {},
  };
  const handler = protocolHandler(
    () => controlServer(db, owner, false, null, objects),
    false,
  );
  const done = await callTool(handler, 'tidy_releases', {});
  assert.deepEqual(done.data, {
    memberships: 0,
    outputs: 0,
    skipped: 0,
    objects: 0,
    bytes: 0,
    objectsLeft: 0,
    more: false,
  });
  assert.match(
    done.text,
    /Removed the membership of 0 row\(s\) and 0 saved output\(s\) and asked the bucket to delete 0 stored object\(s\) \(0 B as recorded, not measured\)\./,
  );
  const service = protocolHandler(
    () => controlServer(db, undefined, false),
    false,
  );
  const refused = await call(service, 'tools/call', {
    name: 'tidy_releases',
    arguments: {},
  });
  assert.ok(refused.error || refused.result.isError);
  for (const h of [handler, service]) await h.close();
});

test('completed task detail reads only saved task and jobs', async () => {
  const db = localD1();
  const handler = protocolHandler(() => controlServer(db, owner, false), false);
  const reads: string[] = [];
  const prepare = db.prepare;
  db.prepare = sql => {
    reads.push(sql);
    return prepare(sql);
  };
  const created = await callTool(handler, 'request_task', {
    request_key: 'done',
    instruction: 'Roll back',
    steps: ['rollback'],
  });
  assert.equal(created.data.state, 'completed');
  assert.ok(
    !reads.some(sql => sql.includes('SELECT r.id FROM releases r WHERE')),
  );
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
  const db = localD1();
  const handler = protocolHandler(() => controlServer(db, owner, false), false);
  const reads: string[] = [];
  const prepare = db.prepare;
  db.prepare = sql => {
    reads.push(sql);
    return prepare(sql);
  };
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
  assert.ok(
    !reads.some(sql => sql.includes('SELECT r.id FROM releases r WHERE')),
  );
  await handler.close();
});
