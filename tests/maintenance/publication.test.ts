import test from 'node:test';
import assert from 'node:assert/strict';
import {
  open,
  runAttempt,
} from '../../services/maintenance/control/src/attempt.ts';
import {stalePackages} from '../../services/maintenance/control/src/dependents.ts';
import {
  publishScope,
  publishStatements,
  type PublishSpec,
} from '../../services/maintenance/control/src/publication.ts';
import {
  attemptId,
  keysUnder,
  type Intent,
} from '../../services/maintenance/control/src/records.ts';
import {recover} from '../../services/maintenance/control/src/recovery.ts';
import {withdraw} from '../../services/maintenance/control/src/withdrawal.ts';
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

const REVISIONS = ['rev-1', 'rev-2'];

type Db = ReturnType<typeof localD1>;

/** The same synthetic data every time: two source revisions, each with one scope that has a
 *  staged first generation, and one open task. A restore is a second database seeded like this. */
function seed(db: Db, state = 'running') {
  for (const revision of REVISIONS)
    saveSource(db, revision, 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
  REVISIONS.forEach((revision, index) => {
    const scope = `s${index + 1}`;
    db.sqlite.exec(`
      INSERT INTO scope(id, source_id, native_scope) VALUES ('${scope}', '${revision}:source', 'n');
      INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
        basis_digest, capabilities_json, coverage_json, coverage_state)
      VALUES ('${scope}', 1, '${revision}:text', 'c', 'f', '${A}', '[]', '{}', 'known_empty');`);
  });
  db.sqlite
    .prepare(
      `INSERT INTO control_task(id, requester, request_key, instruction, scope_json, basis_digest,
      revision, state, outcome_json) VALUES (?, 'owner', 'k', 'x', '{}', ?, 1, ?, '{}')`,
    )
    .run(TASK.id, A, state);
}

const spec = (scope = 's1', generation = 1): PublishSpec => ({
  scope_id: scope,
  generation,
  kind: 'publish',
  quality_receipt: 'receipt:q',
  command_scope_receipt: 'scope:c',
});

function world() {
  const db = localD1();
  seed(db);
  return controlEnv(db);
}

const activeOf = (db: Db, scope = 's1') =>
  (
    db.sqlite
      .prepare('SELECT active_generation AS g FROM scope WHERE id = ?')
      .get(scope) as {g: number | null}
  ).g;

test('a checked generation becomes active alone, and a repeat after a lost response changes nothing', async () => {
  const {db, env, files} = world();
  const first = await publishScope(env, TASK, spec());
  assert.equal(first.state, 'committed');
  assert.deepEqual([activeOf(db, 's1'), activeOf(db, 's2')], [1, null]);
  assert.ok(
    [...files.keys()].some(key => key.startsWith('records/intents/s1/')),
  );
  assert.ok(
    [...files.keys()].some(key => key.startsWith('records/receipts/s1/')),
  );
  const again = await publishScope(env, TASK, spec());
  assert.deepEqual(again, first);
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) AS n FROM control_attempt').get()?.n,
    1,
  );
});

/** A second generation of s1, staged after the first one was published. */
const stageSecond = (db: Db) =>
  db.sqlite.exec(`
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('s1', 2, 'rev-1:text', 'c', 'f', '${B}', '[]', '{}', 'known_empty');`);

test('a build pinned to an older basis cannot overwrite what was published in between', async () => {
  const {db, env} = world();
  assert.equal((await publishScope(env, TASK, spec())).state, 'committed');
  stageSecond(db);
  const late = await publishScope(env, TASK, {
    ...spec('s1', 2),
    expected_basis: null,
  });
  assert.equal(late.state, 'rejected');
  assert.equal(activeOf(db), 1);
  const current = await publishScope(env, TASK, {
    ...spec('s1', 2),
    expected_basis: A,
  });
  assert.equal(current.state, 'committed');
  assert.equal(activeOf(db), 2);
});

test('no other publication of a scope starts until the previous outcome has its receipt', async () => {
  const {db, env} = world();
  const create = env.records.create;
  let failing = true;
  env.records.create = async (key, text) =>
    failing && key.startsWith('records/receipts/')
      ? false
      : create.call(env.records, key, text);
  assert.equal((await publishScope(env, TASK, spec())).state, 'unresolved');
  stageSecond(db);
  const next = {...spec('s1', 2), expected_basis: A};
  const held = await publishScope(env, TASK, next);
  assert.equal(held.state, 'blocked');
  // The guard is in the insert itself: a caller that skipped the repair still cannot open.
  const before = db.sqlite
    .prepare('SELECT COUNT(*) AS n FROM control_attempt')
    .get();
  await open(env, intentOf({attempt_id: '2'.repeat(64), attempt: 2}));
  assert.deepEqual(
    db.sqlite.prepare('SELECT COUNT(*) AS n FROM control_attempt').get(),
    before,
  );
  assert.equal(activeOf(db), 1);
  failing = false;
  assert.equal((await publishScope(env, TASK, next)).state, 'committed');
  assert.equal(activeOf(db), 2);
});

/** An attempt whose transaction is not the checked basis, as a stale candidate would be. */
function intentOf(overrides: Partial<Intent> = {}): Intent {
  return {
    v: 1,
    kind: 'publish',
    scope_id: 's1',
    attempt_id: '1'.repeat(64),
    attempt: 1,
    task_id: TASK.id,
    task_revision: TASK.revision,
    generation: 1,
    input_digest: A,
    candidate_digest: A,
    expected_basis: null,
    resulting_basis: A,
    quality_ref: 'receipt:q',
    scope_ref: 'scope:c',
    ...overrides,
  };
}

const refused = async (
  env: ReturnType<typeof world>['env'],
  intent: Intent,
) => {
  const outcome = await runAttempt(env, intent, () =>
    publishStatements(env, TASK, intent),
  );
  assert.equal(outcome.state, 'rejected', JSON.stringify(outcome));
};

test('stale, cancelled, excluded and deleting candidates are refused and leave current data unchanged', async () => {
  const stale = world();
  await refused(stale.env, intentOf({expected_basis: B}));
  assert.equal(activeOf(stale.db), null);

  const cancelled = world();
  cancelled.db.sqlite.exec(
    `UPDATE control_task SET state = 'cancelled', revision = 2 WHERE id = 'task-1'`,
  );
  const blocked = await publishScope(cancelled.env, TASK, spec());
  assert.equal(blocked.state, 'blocked');
  assert.equal(activeOf(cancelled.db), null);

  const excluded = world();
  excluded.db.sqlite.exec(
    `INSERT INTO control_exclusion(source_or_component_id, decision_ref, task_id, revision, active)
    VALUES ('rev-1', 'owner-decision:1', 'task-1', 1, 1)`,
  );
  await refused(excluded.env, intentOf());
  assert.equal(activeOf(excluded.db), null);

  // A staged generation that reads an object now being deleted cannot be published.
  const deleting = world();
  deleting.db.sqlite.exec(`
    INSERT INTO object(id, scope_id, component_id, object_key, byte_count, sha256, format, input_method_digest)
    VALUES ('o1', 's1', 'rev-1:text', 'objects/o1', 10, '${A}', 'f', '${B}');
    UPDATE scope_generation SET coverage_state = 'available' WHERE scope_id = 's1';
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction, basis_json,
      mapping_state, uncertainty, coverage_state, object_id, byte_start, byte_length, sha256, dependency_id)
    VALUES ('s1', 1, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none', 'available', 'o1', 0, 5, '${A}', '${C}');
    UPDATE object SET state = 'deleting' WHERE id = 'o1';`);
  await refused(deleting.env, intentOf());
  assert.equal(activeOf(deleting.db), null);
});

test('a second attempt of a scope waits for the open one, and a referenced object cannot be claimed for deletion', async () => {
  const {db, env} = world();
  const held = intentOf();
  assert.equal(await open(env, held), null);
  const waiting = await publishScope(env, TASK, spec());
  assert.equal(waiting.state, 'blocked');
  assert.equal(activeOf(db), null);

  const claimed = world();
  claimed.db.sqlite.exec(`
    INSERT INTO object(id, scope_id, component_id, object_key, byte_count, sha256, format, input_method_digest)
    VALUES ('o1', 's1', 'rev-1:text', 'objects/o1', 10, '${A}', 'f', '${B}');
    UPDATE scope_generation SET coverage_state = 'available' WHERE scope_id = 's1';
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction, basis_json,
      mapping_state, uncertainty, coverage_state, object_id, byte_start, byte_length, sha256, dependency_id)
    VALUES ('s1', 1, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none', 'available', 'o1', 0, 5, '${A}', '${C}');`);
  assert.equal(
    (await publishScope(claimed.env, TASK, spec())).state,
    'committed',
  );
  assert.throws(
    () =>
      claimed.db.sqlite.exec(
        `UPDATE object SET state = 'deleting' WHERE id = 'o1'`,
      ),
    /active references/,
  );
  assert.throws(
    () => claimed.db.sqlite.exec(`DELETE FROM object WHERE id = 'o1'`),
    /Retain object identity/,
  );
});

/** A restored database: the seed again, with the records outside it untouched. */
function restored(source: ReturnType<typeof world>) {
  const db = localD1();
  seed(db, 'running');
  return {db, env: {...source.env, db}};
}

const RECOVERY = {id: TASK.id, revision: 1};

test('after a restore only committed attempts are replayed; rejected ones can no longer commit', async () => {
  const w = world();
  assert.equal(
    (await publishScope(w.env, TASK, spec('s1'))).state,
    'committed',
  );
  // A second proven publication of the same scope: a rewind must replay both, in order.
  stageSecond(w.db);
  assert.equal(
    (await publishScope(w.env, TASK, {...spec('s1', 2), expected_basis: A}))
      .state,
    'committed',
  );
  await refused(
    w.env,
    intentOf({scope_id: 's2', attempt_id: '2'.repeat(64), expected_basis: B}),
  );
  const back = restored(w);
  stageSecond(back.db);
  const done = await recover(back.env, RECOVERY);
  assert.equal(done.replayed.length, 2);
  assert.equal(done.rejected.length, 1);
  assert.deepEqual(done.withheld, []);
  assert.deepEqual(
    [activeOf(back.db, 's1'), activeOf(back.db, 's2')],
    [2, null],
  );
  // The rejected attempt is marked in the restored database and cannot be committed any more.
  assert.equal(
    back.db.sqlite
      .prepare(`SELECT state FROM control_attempt WHERE attempt_id = ?`)
      .get('2'.repeat(64))?.state,
    'rejected',
  );
  const repeated = await recover(back.env, RECOVERY);
  assert.deepEqual([repeated.replayed, repeated.withheld], [[], []]);
});

test('recovery never turns a missing outcome or a failed replay into a rejection; both scopes are withheld and stay closed', async () => {
  const w = world();
  const lost = intentOf({scope_id: 's2', attempt_id: '3'.repeat(64)});
  await w.records.create(
    `records/intents/s2/${lost.attempt_id}.json`,
    JSON.stringify(lost),
  );
  assert.equal(
    (await publishScope(w.env, TASK, spec('s1'))).state,
    'committed',
  );
  // The restored database has lost the staged generation, so the committed attempt cannot replay.
  const back = restored(w);
  back.db.sqlite.exec('PRAGMA foreign_keys = OFF');
  back.db.sqlite.exec(`DELETE FROM scope_generation WHERE scope_id = 's1'`);
  const done = await recover(back.env, RECOVERY);
  assert.deepEqual(done.withheld, ['s1', 's2']);
  assert.equal(activeOf(back.db, 's1'), null);
  // No receipt and no decision: unresolved and kept open, so no other attempt of s2 can start.
  assert.deepEqual(done.unresolved, ['3'.repeat(64)]);
  assert.deepEqual(done.rejected, []);
  const attempts = back.db.sqlite
    .prepare(`SELECT scope_id, state FROM control_attempt ORDER BY scope_id`)
    .all();
  // The proven commit of s1 stays open instead of becoming a rejection.
  assert.deepEqual(
    attempts.map(item => item.state),
    ['intended', 'intended'],
  );
  // Neither withheld scope accepts a fresh publication until it is repaired.
  assert.equal(
    (await publishScope(back.env, TASK, spec('s2'))).state,
    'blocked',
  );
});

test('a current withdrawal survives a restore and wins over a replayed publication', async () => {
  const w = world();
  assert.equal(
    (await publishScope(w.env, TASK, spec('s1'))).state,
    'committed',
  );
  const owner = await withdraw(w.env, TASK, 'rev-2', 'owner-decision:2');
  assert.equal(owner.state, 'withdrawn');
  const back = restored(w);
  const done = await recover(back.env, RECOVERY);
  assert.deepEqual(done.withdrawals, ['rev-2']);
  assert.equal(
    back.db.sqlite
      .prepare(
        `SELECT withdrawn FROM source_component WHERE source_revision_id = 'rev-2'`,
      )
      .get()?.withdrawn,
    1,
  );
  assert.equal(
    activeOf(back.db, 's1'),
    1,
    'what was not withdrawn is restored',
  );
  // A later publication of the withdrawn source is refused.
  const later = await publishScope(back.env, RECOVERY, spec('s2'));
  assert.notEqual(later.state, 'committed');
  assert.equal(activeOf(back.db, 's2'), null);
});

test('withdrawing needs a known revision, and lifting it is a later decision of the owner', async () => {
  const {db, env, files} = world();
  assert.equal(
    (await withdraw(env, TASK, 'nothing', 'owner-decision:1')).state,
    'blocked',
  );
  assert.equal(
    (await withdraw(env, TASK, 'rev-1', 'owner-decision:1')).state,
    'withdrawn',
  );
  assert.equal(
    (await withdraw(env, TASK, 'rev-1', 'owner-decision:1')).state,
    'withdrawn',
  );
  assert.equal(
    (await withdraw(env, TASK, 'rev-1', 'owner-decision:3', false)).state,
    'lifted',
  );
  assert.equal(
    (await keysUnder(env.records, 'records/withdrawals/rev-1/')).length,
    2,
  );
  assert.equal(
    db.sqlite
      .prepare(
        `SELECT withdrawn FROM source_component WHERE source_revision_id = 'rev-1'`,
      )
      .get()?.withdrawn,
    0,
  );
  assert.ok(files.size >= 2);
  // The exclusion of the first decision no longer excludes, and a restore keeps it lifted.
  const exclusions = () =>
    db.sqlite
      .prepare(
        `SELECT decision_ref, active FROM control_exclusion ORDER BY decision_ref`,
      )
      .all();
  assert.deepEqual(
    exclusions().map(item => item.active),
    [0, 0],
  );
  // A database restored from before the lift still shows it excluded; recovery lifts it again.
  db.sqlite.exec(
    `UPDATE control_exclusion SET active = 1 WHERE decision_ref = 'owner-decision:1';
    UPDATE source_component SET withdrawn = 1 WHERE source_revision_id = 'rev-1';`,
  );
  await recover(env, RECOVERY);
  assert.deepEqual(
    exclusions().map(item => item.active),
    [0, 0],
  );
});

/** A source scope whose one record changes identity, and two packages that name records. */
function packages(db: Db) {
  saveSource(db, 'pkg-1', 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
  db.sqlite.exec(`
    INSERT INTO scope(id, source_id, native_scope) VALUES ('p1', 'pkg-1:source', 'a'), ('p2', 'pkg-1:source', 'b');
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction, basis_json,
      mapping_state, uncertainty, coverage_state, dependency_id)
    VALUES ('s1', 1, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none', 'known_empty', '${A}'),
           ('s2', 1, 'rev-2:text', 'u', '{"source_revision_id":"rev-2"}', 'k', 'd', '{}', 'exact', 'none', 'known_empty', '${C}');
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('p1', 1, 'pkg-1:text', 'c', 'f', '${A}', '[]', '{}', 'known_empty'),
           ('p2', 1, 'pkg-1:text', 'c', 'f', '${A}', '[]', '{}', 'known_empty');
    INSERT INTO scope_package(scope_id, generation, component_id, subject, dependency_id)
    VALUES ('p1', 1, 'pkg-1:text', 'x', '${B}'), ('p2', 1, 'pkg-1:text', 'y', '${B}');
    INSERT INTO package_entry(scope_id, generation, ordinal, kind, target_scope_id, target_dependency_id,
      native_ref_json, attribution) VALUES
      ('p1', 1, 0, 'held', 's1', '${A}', '{}', 'a'), ('p2', 1, 0, 'held', 's2', '${C}', '{}', 'a');`);
}

test('a source change withholds only the package entries that named the old record', async () => {
  const w = world();
  packages(w.db);
  const sources = [spec('s1'), spec('s2'), spec('p1'), spec('p2')];
  for (const item of sources)
    assert.equal(
      (await publishScope(w.env, TASK, item)).state,
      'committed',
      item.scope_id,
    );
  assert.deepEqual((await stalePackages(w.db)).packages, []);
  const visible = () =>
    (
      w.db.sqlite
        .prepare('SELECT scope_id FROM active_package_entry ORDER BY scope_id')
        .all() as {scope_id: string}[]
    ).map(row => row.scope_id);
  assert.deepEqual(visible(), ['p1', 'p2']);

  // One source revision gets a corrected record under a new identity and generation.
  w.db.sqlite.exec(`
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('s1', 2, 'rev-1:text', 'c', 'f', '${B}', '[]', '{}', 'known_empty');
    INSERT INTO literary_unit(scope_id, generation, component_id, unit_key, native_ref_json, kind, direction, basis_json,
      mapping_state, uncertainty, coverage_state, dependency_id)
    VALUES ('s1', 2, 'rev-1:text', 'u', '{"source_revision_id":"rev-1"}', 'k', 'd', '{}', 'exact', 'none', 'known_empty', '${B}');`);
  assert.equal(
    (await publishScope(w.env, TASK, spec('s1', 2))).state,
    'committed',
  );

  const stale = await stalePackages(w.db);
  assert.deepEqual(JSON.parse(JSON.stringify(stale.packages)), [
    {scope_id: 'p1', generation: 1, stale_entries: 1},
  ]);
  assert.deepEqual((await stalePackages(w.db, 's2')).packages, []);
  assert.deepEqual(
    visible(),
    ['p2'],
    'a package never serves an entry of the old record',
  );
  assert.equal(activeOf(w.db, 'p2'), 1, 'the unrelated package is untouched');

  // Publishing a refreshed candidate of the package makes its entry current again.
  w.db.sqlite.exec(`
    INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format,
      basis_digest, capabilities_json, coverage_json, coverage_state)
    VALUES ('p1', 2, 'pkg-1:text', 'c', 'f', '${B}', '[]', '{}', 'known_empty');
    INSERT INTO scope_package(scope_id, generation, component_id, subject, dependency_id)
    VALUES ('p1', 2, 'pkg-1:text', 'x', '${C}');
    INSERT INTO package_entry(scope_id, generation, ordinal, kind, target_scope_id, target_dependency_id,
      native_ref_json, attribution) VALUES ('p1', 2, 0, 'held', 's1', '${B}', '{}', 'a');`);
  assert.equal(
    (await publishScope(w.env, TASK, spec('p1', 2))).state,
    'committed',
  );
  assert.deepEqual((await stalePackages(w.db)).packages, []);
  assert.deepEqual(visible(), ['p1', 'p2']);
});

test('an attempt id is the same for the same task, scope, kind and number', async () => {
  const one = await attemptId('s1', 'task-1', 1, 'publish', 1);
  assert.equal(one, await attemptId('s1', 'task-1', 1, 'publish', 1));
  assert.notEqual(one, await attemptId('s1', 'task-1', 1, 'publish', 2));
});
