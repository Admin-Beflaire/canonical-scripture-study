import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelTask,
  claimTask,
  createTask,
  linkRun,
  readTask,
  writeResult,
  type Sql,
} from '../src/tasks.ts';
import {controlDb} from './harness.ts';

const T = '2026-12-17T10:00:00Z';

async function task(sql: Sql, id = 't-1') {
  await createTask(sql, {
    id,
    instance: 'test',
    note: 'n',
    steps: '[]',
    created: T,
    cutoff: T,
  });
  return id;
}

const run = (runId: number, attempt = 1) => ({
  task: 't-1',
  instance: 'test',
  runId,
  attempt,
});

test('link and claim in either order end with the same run, and a second run is refused', async () => {
  for (const order of ['link first', 'claim first']) {
    const {sql} = controlDb();
    await task(sql);
    if (order === 'link first') assert.ok(await linkRun(sql, 't-1', 7, T));
    assert.ok(await claimTask(sql, run(7), T));
    if (order === 'claim first') assert.ok(await linkRun(sql, 't-1', 7, T));
    assert.equal(await claimTask(sql, run(8), T), false);
    assert.equal(await linkRun(sql, 't-1', 8, T), false);
    assert.ok(
      await claimTask(sql, run(7), '2026-12-17T10:05:00Z'),
      'a repeated claim after a lost response',
    );
    const row = (await readTask(sql, 't-1'))!;
    assert.equal(row.run_id, 7);
    assert.equal(row.claimed, T);
  }
});

test('a re-run attempt and a claim for another instance are refused', async () => {
  const {sql} = controlDb();
  await task(sql);
  assert.equal(await claimTask(sql, run(7, 2), T), false);
  assert.equal(await claimTask(sql, {...run(7), instance: 'other'}, T), false);
  assert.equal((await readTask(sql, 't-1'))!.run_id, null);
});

test('result writes are fenced by the linked, claiming run', async () => {
  const {sql} = controlDb();
  await task(sql);
  await linkRun(sql, 't-1', 7, T);
  assert.equal(
    await writeResult(sql, {task: 't-1', runId: 7}, '{}', T),
    false,
    'not claimed',
  );
  await claimTask(sql, run(7), T);
  assert.equal(
    await writeResult(sql, {task: 't-1', runId: 8}, '{}', T),
    false,
    'not linked',
  );
  assert.ok(await writeResult(sql, {task: 't-1', runId: 7}, '{"steps":[]}', T));
  assert.ok(
    await writeResult(sql, {task: 't-1', runId: 7}, '{"steps":[]}', T, true),
  );
  const row = (await readTask(sql, 't-1'))!;
  assert.equal(row.done, 1);
  assert.equal(await cancelTask(sql, 't-1', T), false);
});

test('cancel and claim in either order leave exactly one in effect', async () => {
  const cancelled = controlDb().sql;
  await task(cancelled);
  assert.ok(await cancelTask(cancelled, 't-1', T));
  assert.ok(await cancelTask(cancelled, 't-1', T), 'repeatable');
  assert.equal(await claimTask(cancelled, run(7), T), false);
  assert.equal((await readTask(cancelled, 't-1'))!.claimed, null);

  const claimed = controlDb().sql;
  await task(claimed);
  assert.ok(await claimTask(claimed, run(7), T));
  assert.equal(await cancelTask(claimed, 't-1', T), false);
  assert.equal((await readTask(claimed, 't-1'))!.void, 0);
});
