import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batchDigest,
  correctScope,
  batchProblem,
  type CorrectionBatch,
} from '../../services/maintenance/control/src/correction.ts';
import {publishScope} from '../../services/maintenance/control/src/publication.ts';
import {
  checkAndPublish,
  selectCandidate,
} from '../../services/maintenance/control/src/publish-step.ts';
import type {TaskRow} from '../../services/maintenance/control/src/tasks.ts';
import {localD1} from './d1.ts';
import {
  controlEnv,
  saveSource,
  SYNTHETIC_ADMISSION,
  A,
  B,
  C,
  TASK,
} from './sources.ts';

/** A scope with its first generation active and one literary unit. */
async function world() {
  const db = localD1();
  saveSource(db, 'rev-1', 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
  db.sqlite.exec(`
    INSERT INTO scope(id, source_id, native_scope) VALUES ('s1', 'rev-1:source', 'n');
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('s1', 1, 'rev-1:text', 'c', 'f', '${A}', '[]', '{}', 'known_empty');
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction,
      basis_json, mapping_state, uncertainty, coverage_state, dependency_id)
    VALUES ('s1', 1, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none',
      'known_empty', '${A}');
    INSERT INTO control_task(id, requester, request_key, instruction, scope_json, basis_digest, revision,
      state, outcome_json) VALUES ('task-1', 'owner', 'k', 'x', '{}', '${A}', 1, 'running', '{}');`);
  const w = controlEnv(db);
  await publishScope(w.env, TASK, {
    scope_id: 's1',
    generation: 1,
    kind: 'publish',
    quality_receipt: 'receipt:q',
    command_scope_receipt: 'scope:c',
  });
  return w;
}

const unit = (dependency: string) => ({
  scope_id: 's1',
  generation: 1,
  component_id: 'rev-1:text',
  unit_key: 'u',
  native_ref_json: {source_revision_id: 'rev-1'},
  kind: 'k',
  direction: 'd',
  basis_json: {},
  mapping_state: 'exact',
  uncertainty: 'none',
  coverage_state: 'known_empty',
  dependency_id: dependency,
});

const batch = (over: Partial<CorrectionBatch> = {}): CorrectionBatch => ({
  scope_id: 's1',
  expected_basis: A,
  resulting_basis: B,
  changes: [
    {table: 'literary_unit', previous: unit(A), replacement: unit(C)},
    {
      table: 'scope_generation',
      previous: {scope_id: 's1', generation: 1, basis_digest: A},
      replacement: {scope_id: 's1', generation: 1, basis_digest: B},
    },
  ],
  objects: [],
  ...over,
});

const row = (w: Awaited<ReturnType<typeof world>>) =>
  w.db.sqlite
    .prepare(
      `SELECT g.basis_digest AS basis, u.dependency_id AS dependency FROM scope_generation g
    JOIN literary_unit u ON u.scope_id = g.scope_id AND u.generation = g.generation WHERE g.scope_id = 's1'`,
    )
    .get() as {basis: string; dependency: string};

test('a correction changes the records and the basis together, and a repeat after a lost response changes nothing', async () => {
  const w = await world();
  const done = await correctScope(w.env, TASK, batch());
  assert.equal(done.state, 'committed', JSON.stringify(done));
  assert.deepEqual({...row(w)}, {basis: B, dependency: C});
  assert.ok(
    w.files.has(`records/corrections/${await batchDigest(batch())}.json`),
  );
  assert.deepEqual(await correctScope(w.env, TASK, batch()), done);
  assert.equal(
    w.db.sqlite.prepare('SELECT COUNT(*) AS n FROM control_attempt').get()?.n,
    2,
  );
});

test('a correction of a changed basis or a record that is no longer the proposed one applies nothing', async () => {
  const w = await world();
  const stale = await correctScope(w.env, TASK, batch({expected_basis: C}));
  assert.equal(stale.state, 'rejected');
  const moved = batch({
    changes: [
      {table: 'literary_unit', previous: unit(B), replacement: unit(C)},
      batch().changes[1],
    ],
  });
  assert.equal((await correctScope(w.env, TASK, moved)).state, 'rejected');
  assert.deepEqual({...row(w)}, {basis: A, dependency: A});
});

test('a batch that is not about the active generation, or touches another scope, is refused before anything is written', async () => {
  const w = await world();
  assert.match(
    batchProblem(
      batch({
        changes: [
          {
            table: 'literary_unit',
            previous: {...unit(A), scope_id: 's2'},
            replacement: null,
          },
        ],
      }),
    )!,
    /another scope/,
  );
  assert.match(batchProblem(batch({resulting_basis: A}))!, /change the basis/);
  assert.match(
    batchProblem(
      batch({
        changes: [
          {
            table: 'sqlite_master',
            previous: null,
            replacement: {scope_id: 's1'},
          },
        ],
      }),
    )!,
    /unknown table/,
  );
  const elsewhere = batch({
    changes: [
      {
        table: 'literary_unit',
        previous: {...unit(A), generation: 2},
        replacement: {...unit(C), generation: 2},
      },
    ],
  });
  assert.equal((await correctScope(w.env, TASK, elsewhere)).state, 'blocked');
  assert.equal(
    w.db.sqlite.prepare('SELECT COUNT(*) AS n FROM control_attempt').get()?.n,
    1,
  );
});

/** A build task that pinned the active generation, and a select task that names it. */
function tasks(w: Awaited<ReturnType<typeof world>>) {
  const scope = (steps: string[], constraints = {}) =>
    JSON.stringify({
      steps,
      inputs: [{kind: 'source_revision', id: 'rev-1'}],
      operations: [],
      extent: {},
      capabilities: [],
      constraints,
      decision_refs: [],
    });
  const outcome = JSON.stringify({
    completed_extent: {},
    remaining_extent: {},
    limitations: [],
    scope_pin: {scope_id: 's1', generation: 1, expected_scope_basis: A},
  });
  const insert = w.db.sqlite.prepare(
    `INSERT INTO control_task(id, requester, request_key, instruction, scope_json, basis_digest, revision,
    state, outcome_json) VALUES (?, 'owner', ?, 'x', ?, ?, 1, 'running', ?)`,
  );
  insert.run('build', 'b', scope(['build']), A, outcome);
  insert.run(
    'select',
    's',
    scope(['select'], {candidate: 'build'}),
    B,
    JSON.stringify({
      completed_extent: {},
      remaining_extent: {},
      limitations: [],
    }),
  );
  const get = (id: string) =>
    w.db.sqlite
      .prepare('SELECT * FROM control_task WHERE id = ?')
      .get(id) as unknown as TaskRow;
  return get;
}

const QUALITY = {
  artifact_id: `receipt:${'a'.repeat(32)}`,
  sha256: 'a'.repeat(64),
  byte_count: 1,
};

test('a checked correction waits for select, is checked again against its pinned basis, and is not applied over a change made in between', async () => {
  for (const intervening of [false, true]) {
    const w = await world();
    const get = tasks(w);
    await checkAndPublish(w.env, get('build'), QUALITY, B, batch());
    const built = get('build');
    assert.equal(built.state, 'checked');
    assert.ok(built.scope_ref?.startsWith('scope:'), 'a real scope receipt');
    assert.equal(built.quality_ref, QUALITY.artifact_id);
    assert.equal(row(w).basis, A, 'not applied without select');
    if (intervening) {
      // Another change reaches the active generation first.
      const other = batch({
        resulting_basis: C,
        changes: [
          batch().changes[0],
          {
            table: 'scope_generation',
            previous: {scope_id: 's1', generation: 1, basis_digest: A},
            replacement: {scope_id: 's1', generation: 1, basis_digest: C},
          },
        ],
      });
      assert.equal((await correctScope(w.env, TASK, other)).state, 'committed');
    }
    await selectCandidate(w.env, get('select'));
    assert.equal(get('select').state, intervening ? 'blocked' : 'completed');
    assert.equal(row(w).basis, intervening ? C : B);
  }
});
