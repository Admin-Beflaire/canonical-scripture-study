import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  D1Database,
  D1Statement,
} from '../../services/maintenance/control/src/d1.ts';
import {measureD1} from '../../services/maintenance/control/src/d1-metrics.ts';

test('stage metrics keep actual batch and single-row metadata and report failed calls', async t => {
  const log = t.mock.method(console, 'log', (value: unknown) => {
    assert.ok(value);
  });
  const statement: D1Statement = {
    bind: () => statement,
    async first() {
      throw new Error('first omits metadata');
    },
    async all<T>() {
      return {
        results: [{id: 1}] as unknown as T[],
        meta: {rows_read: 3, rows_written: 0},
      };
    },
    async run() {
      throw new Error('lost response');
    },
  };
  const db: D1Database = {
    prepare: () => statement,
    async batch(statements) {
      assert.deepEqual(statements, [statement, statement]);
      return [
        {results: [], meta: {rows_read: 5, rows_written: 2}},
        {results: [], meta: {rows_read: 7, rows_written: 11}},
      ];
    },
  };
  await measureD1(db, 'release_write', async measured => {
    assert.deepEqual(await measured.prepare('one').first(), {id: 1});
    await measured.batch([
      measured.prepare('two').bind(1),
      measured.prepare('three'),
    ]);
    await assert.rejects(measured.prepare('four').run());
  });
  assert.equal(log.mock.callCount(), 1);
  const result = log.mock.calls[0].arguments[0] as Record<string, unknown>;
  assert.deepEqual(
    [
      result.d1_calls,
      result.d1_statements,
      result.d1_rows_read,
      result.d1_rows_written,
      result.failed_calls,
      result.missing_metadata,
      result.outcome,
    ],
    [3, 4, 15, 13, 1, 0, 'failed'],
  );
});
