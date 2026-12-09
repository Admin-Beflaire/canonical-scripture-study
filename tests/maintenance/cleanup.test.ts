import test from 'node:test';
import assert from 'node:assert/strict';
import {tidyObjects} from '../../services/maintenance/control/src/cleanup.ts';
import {publishScope} from '../../services/maintenance/control/src/publication.ts';
import {recover} from '../../services/maintenance/control/src/recovery.ts';
import {localD1} from './d1.ts';
import {
  controlEnv,
  saveSource,
  SYNTHETIC_ADMISSION,
  A,
  B,
  TASK,
} from './sources.ts';

const DAY = 24 * 3600 * 1000;

/** One scope with a staged first generation that reads object o1, and an unreferenced object o2. */
function world() {
  const db = localD1();
  saveSource(db, 'rev-1', 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
  db.sqlite.exec(`
    INSERT INTO scope(id, source_id, native_scope) VALUES ('s1', 'rev-1:source', 'n');
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('s1', 1, 'rev-1:text', 'c', 'f', '${A}', '[]', '{}', 'available');
    INSERT INTO object(id, scope_id, component_id, object_key, byte_count, sha256, format, input_method_digest)
    VALUES ('o1', 's1', 'rev-1:text', 'objects/o1', 10, '${A}', 'f', '${B}'),
           ('o2', 's1', 'rev-1:text', 'objects/o2', 10, '${B}', 'f', '${B}');
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction,
      basis_json, mapping_state, uncertainty, coverage_state, object_id, byte_start, byte_length, sha256, dependency_id)
    VALUES ('s1', 1, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none',
      'available', 'o1', 0, 5, '${A}', '${B}');
    INSERT INTO control_task(id, requester, request_key, instruction, scope_json, basis_digest, revision,
      state, outcome_json) VALUES ('task-1', 'owner', 'k', 'x', '{}', '${A}', 1, 'running', '{}');`);
  const w = controlEnv(db);
  w.files.set('objects/o1', '0123456789');
  w.files.set('objects/o2', '0123456789');
  return w;
}

const state = (db: ReturnType<typeof localD1>, id: string) =>
  db.sqlite
    .prepare('SELECT state, retire_after FROM object WHERE id = ?')
    .get(id) as {
    state: string;
    retire_after: number | null;
  };

test('what a staged generation reads is kept; only an unreferenced object is marked', async () => {
  const w = world();
  const {env, db, files} = w;
  const t0 = 1_000_000;
  const first = await tidyObjects(env, t0);
  assert.deepEqual([first.marked, first.claimed, first.retired], [1, 0, 0]);
  // Only the unreferenced object is marked; the staged generation still needs o1.
  assert.ok(state(db, 'o2').retire_after);
  assert.equal(state(db, 'o1').retire_after, null);
  assert.equal(
    files.size,
    2 + 0,
    'nothing is deleted while it may still be needed',
  );
});

test('abandoned staging retires after the window without reusing its generation', async () => {
  const {env, db} = world();
  const start = 1_000_000;
  await tidyObjects(env, start);
  assert.equal(
    db.sqlite.prepare('SELECT retired FROM control_generation_retirement').get()
      ?.retired,
    0,
  );
  await tidyObjects(env, start + 8 * DAY);
  assert.equal(
    db.sqlite.prepare('SELECT retired FROM control_generation_retirement').get()
      ?.retired,
    1,
  );
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) n FROM literary_unit').get()?.n,
    0,
  );
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) n FROM scope_generation').get()?.n,
    1,
  );
  await tidyObjects(env, start + 16 * DAY);
  assert.equal(state(db, 'o1').state, 'retired');
});

test('an unreferenced object is retired after its retention, with the deletion stored first and the key kept', async () => {
  const w = world();
  const {env, db, files} = w;
  db.sqlite.exec(`DELETE FROM literary_unit WHERE unit_key = 'u'`);
  const t0 = 1_000_000;
  const marked = await tidyObjects(env, t0);
  assert.equal(marked.marked, 2);
  assert.equal(state(db, 'o1').state, 'available');
  const early = await tidyObjects(env, t0 + DAY);
  assert.equal(early.claimed, 0, 'readers keep what they may still need');
  const late = await tidyObjects(env, t0 + 8 * DAY);
  assert.deepEqual([late.claimed, late.retired, late.pending], [2, 2, 0]);
  assert.equal(state(db, 'o1').state, 'retired');
  assert.equal(
    [...files.keys()].some(key => key.startsWith('objects/')),
    false,
  );
  assert.ok(files.has('records/deletions/objects/o1.json'));
  // The row and key stay, so a key is never reused.
  assert.throws(
    () =>
      db.sqlite
        .exec(`INSERT INTO object(id, scope_id, component_id, object_key, byte_count, sha256, format,
      input_method_digest) VALUES ('o3', 's1', 'rev-1:text', 'objects/o1', 10, '${A}', 'f', '${B}')`),
    /Object identity already registered/,
  );
  const again = await tidyObjects(env, t0 + 9 * DAY);
  assert.deepEqual([again.marked, again.claimed, again.retired], [0, 0, 0]);
});

test('a claim fails safely against an active reference, and a half-finished deletion is completed by the next round', async () => {
  const w = world();
  const {env, db, files} = w;
  assert.equal(
    (
      await publishScope(env, TASK, {
        scope_id: 's1',
        generation: 1,
        kind: 'publish',
        quality_receipt: 'receipt:q',
        command_scope_receipt: 'scope:c',
      })
    ).state,
    'committed',
  );
  const t0 = 1_000_000;
  await tidyObjects(env, t0);
  const round = await tidyObjects(env, t0 + 8 * DAY);
  assert.equal(round.claimed, 1, 'only the unreferenced object is claimed');
  assert.equal(state(db, 'o1').state, 'available');
  assert.throws(
    () =>
      db.sqlite.exec(`UPDATE object SET state = 'deleting' WHERE id = 'o1'`),
    /active references/,
  );
  // A bucket that fails to delete leaves the claim in place, which no publication accepts.
  db.sqlite.exec(
    `DELETE FROM literary_unit; UPDATE scope SET active_generation = NULL;`,
  );
  await tidyObjects(env, t0 + 20 * DAY);
  const remove = env.objects!.remove;
  env.objects!.remove = async () => {
    throw new Error('bucket unavailable');
  };
  const stuck = await tidyObjects(env, t0 + 30 * DAY);
  assert.equal(stuck.retired, 0);
  env.objects!.remove = remove;
  await tidyObjects(env, t0 + 31 * DAY);
  assert.equal(state(db, 'o2').state, 'retired');
  assert.equal(files.has('objects/o2'), false);
});

test('after a restore, an object whose deletion was recorded is never served: its scope is withheld', async () => {
  const w = world();
  const {env, files} = w;
  // The deletion was recorded before the database was restored to a state that still shows o1 available.
  files.set(
    'records/deletions/objects/o1.json',
    JSON.stringify({v: 1, object_id: 'o1', object_key: 'objects/o1'}),
  );
  w.db.sqlite.exec(
    `UPDATE scope_generation SET quality_receipt = 'q', command_scope_receipt = 'c'`,
  );
  w.db.sqlite.exec(`UPDATE scope SET active_generation = 1 WHERE id = 's1'`);
  const done = await recover(env, TASK);
  assert.deepEqual(done.withheld, ['s1']);
  assert.equal(state(w.db, 'o1').state, 'deleting');
  assert.equal(
    w.db.sqlite
      .prepare(`SELECT active_generation AS g FROM scope WHERE id = 's1'`)
      .get()?.g,
    null,
  );
});

test('an object marked for retirement is protected again when a generation that reads it is published', async () => {
  const {env, db} = world();
  const t0 = 1_000_000;
  await tidyObjects(env, t0);
  assert.ok(
    state(db, 'o2').retire_after,
    'o2 is marked while nothing reads it',
  );
  assert.equal(
    (
      await publishScope(env, TASK, {
        scope_id: 's1',
        generation: 1,
        kind: 'publish',
        quality_receipt: 'receipt:q',
        command_scope_receipt: 'scope:c',
      })
    ).state,
    'committed',
  );
  db.sqlite.exec(`
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('s1', 2, 'rev-1:text', 'c', 'f', '${B}', '[]', '{}', 'available');
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction,
      basis_json, mapping_state, uncertainty, coverage_state, object_id, byte_start, byte_length, sha256, dependency_id)
    VALUES ('s1', 2, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none',
      'available', 'o2', 0, 5, '${A}', '${B}');`);
  const second = await publishScope(env, TASK, {
    scope_id: 's1',
    generation: 2,
    kind: 'publish',
    expected_basis: A,
    quality_receipt: 'receipt:q2',
    command_scope_receipt: 'scope:c2',
  });
  assert.equal(second.state, 'committed');
  // The old retirement time is gone, so dropping the last reference later starts a new retention.
  assert.equal(state(db, 'o2').retire_after, null);
  const round = await tidyObjects(env, t0 + 8 * DAY);
  assert.equal(round.claimed, 0);
  assert.equal(state(db, 'o2').state, 'available');
});

test('a key used by many references is checked once, and a deleted key cannot be published or attached', async () => {
  const {env, db, files} = world();
  db.sqlite.exec(`
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction,
      basis_json, mapping_state, uncertainty, coverage_state, object_id, byte_start, byte_length, sha256, dependency_id)
    VALUES ('s1', 1, 'rev-1:text', 'u2', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none',
      'available', 'o1', 5, 5, '${A}', '${A}');`);
  let heads = 0;
  const head = env.records.head;
  env.records.head = async key => {
    if (key.startsWith('records/deletions/')) heads += 1;
    return head.call(env.records, key);
  };
  const spec = {
    scope_id: 's1',
    generation: 1,
    kind: 'publish' as const,
    quality_receipt: 'receipt:q',
    command_scope_receipt: 'scope:c',
  };
  files.set(
    'records/deletions/objects/o1.json',
    JSON.stringify({v: 1, object_id: 'o1', object_key: 'objects/o1'}),
  );
  const refused = await publishScope(env, TASK, spec);
  assert.equal(refused.state, 'blocked');
  assert.equal(heads, 1, 'two references to o1, one check');
});
