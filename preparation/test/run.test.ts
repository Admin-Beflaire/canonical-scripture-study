import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTask, readTask} from '@css/control/tasks';
import {
  checkoutHead,
  compatibility,
  registryDigest,
} from '../src/compatibility.ts';
import type {CompatDeps, WorkerVersion} from '../src/compatibility.ts';
import {HANDLERS} from '../src/handlers.ts';
import {executeTask} from '../src/runner.ts';
import {ADMISSION, database, instance} from './harness.ts';

const root = new URL('../../', import.meta.url).pathname;

async function task(steps: object[], attempt = 1) {
  const t = instance();
  const control = database('control');
  await createTask(control.index, {
    id: 't-1',
    instance: 'test',
    note: 'private note',
    steps: JSON.stringify(steps),
    created: '2026-12-18T00:00:00Z',
    cutoff: '2026-12-18T00:00:00Z',
  });
  const log: string[] = [];
  const outcome = await executeTask({
    control: control.index,
    run: {task: 't-1', instance: 'test', runId: 7, attempt},
    commit: t.ctx.commit,
    handlers: HANDLERS,
    context: (cutoff, counters) => Object.assign(t.ctx, {cutoff, counters}),
    now: () => new Date('2026-12-18T12:00:00Z'),
    log: line => log.push(line),
  });
  return {outcome, log, row: (await readTask(control.index, 't-1'))!, t};
}

test('a run executes its task once and records each step with its counts', async () => {
  const steps = [
    {op: 'register', source: 'tbesh', args: {admission: ADMISSION}},
    {op: 'acquire', source: 'tbesh', args: {}},
    {op: 'prepare', source: 'tbesh', args: {}},
    {op: 'check', source: 'tbesh', args: {}},
    {op: 'index', source: 'tbesh', args: {}},
  ];
  const rerun = await task(steps, 2);
  assert.equal(rerun.outcome, 'not claimed');
  assert.deepEqual(
    [rerun.row.claimed, rerun.row.result, rerun.t.maintenance.objects.size],
    [null, null, 0],
  );
  assert.match(rerun.log[0], /^not claimed: .*re-run/);
  const {outcome, log, row} = await task(steps);
  assert.equal(outcome, 'done');
  assert.equal(row.done, 1);
  const result = JSON.parse(row.result!);
  assert.deepEqual(
    result.steps.map((s: {outcome: string}) => s.outcome),
    ['ok', 'ok', 'ok', 'ok', 'ok'],
  );
  assert.ok(result.steps[2].objects.put > 0);
  assert.deepEqual(Object.keys(result.steps[4]).slice(-4), [
    'ms',
    'objects',
    'r2',
    'd1',
  ]);
  assert.match(log[2], /^3\/5 ok ms=\d+ put=\d+/);
  assert.ok(
    !log.join('\n').includes('private note') &&
      !log.join('\n').includes(ADMISSION),
  );
});

test('a failing step stops the run with its code; invalid steps fail as input before any operation', async () => {
  const failed = await task([
    {op: 'register', source: 'tbesh', args: {}},
    {op: 'acquire', source: 'tbesh', args: {}},
  ]);
  assert.equal(failed.outcome, 'failed');
  const result = JSON.parse(failed.row.result!);
  assert.deepEqual(
    [result.error.step, result.error.code, result.steps.length],
    [0, 'rights', 1],
  );
  assert.equal(failed.row.done, 0);
  const invalid = await task([
    {op: 'prepare', source: 'tbesh', args: {}},
    {op: 'unknown', args: {}},
  ]);
  assert.deepEqual(
    [
      JSON.parse(invalid.row.result!).error.code,
      JSON.parse(invalid.row.result!).steps,
    ],
    ['input', []],
  );
  assert.equal(invalid.t.maintenance.objects.size, 0);
});

test('compatibility requires equal version, applied and checkout heads and the registry digest', async () => {
  const dbs = {
    text: database('text'),
    saids: database('saids'),
    control: database('control'),
  };
  const heads = {
    text: checkoutHead(root, 'text'),
    saids: checkoutHead(root, 'saids'),
    control: checkoutHead(root, 'control'),
  };
  const commit = 'b'.repeat(40);
  const deps = (
    registry = registryDigest(root),
    text = heads.text,
  ): CompatDeps => ({
    instance: 'test',
    ids: {TEXT_DB_ID: 't', SAIDS_DB_ID: 's', CONTROL_DB_ID: 'c'},
    root,
    database: id => ({t: dbs.text, s: dbs.saids, c: dbs.control})[id]!.index,
    async activeVersion(script): Promise<WorkerVersion> {
      return script.endsWith('-study')
        ? {
            message: `commit ${commit} text ${text} saids ${heads.saids}`,
            d1: {TEXT_DB: 't', SAIDS_DB: 's'},
          }
        : {
            message: `commit ${commit} control ${heads.control} registry ${registry}`,
            d1: {CONTROL_DB: 'c'},
          };
    },
  });
  assert.deepEqual(await compatibility(deps()), []);
  const mismatches = await compatibility(deps('0'.repeat(16), '0002_next.sql'));
  assert.equal(mismatches.length, 2);
  assert.match(
    mismatches.join('\n'),
    /text: version 0002_next\.sql, applied 0001/,
  );
  assert.match(mismatches.join('\n'), /control registry/);
});
