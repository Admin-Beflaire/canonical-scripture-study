import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {delimiter, dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {localD1} from './d1.ts';
import {fakeGitHub} from './github.ts';
import {GitHubActions} from '../../services/maintenance/control/src/github.ts';
import {
  requestTask,
  taskReport,
  type TaskRequest,
} from '../../services/maintenance/control/src/tasks.ts';
import {advance} from '../../services/maintenance/control/src/progress.ts';
import {jobRoutes} from '../../services/maintenance/control/src/jobs.ts';
import {sha256} from '../../services/maintenance/control/src/d1.ts';
import type {Recipe} from '../../services/maintenance/control/src/contracts.ts';
import type {RecordStore} from '../../services/maintenance/control/src/store.ts';
import {study} from '../../services/study/src/coordinator.ts';
import type {Batch} from '../../services/study/src/results/batch.ts';
import type {Env} from '../../services/maintenance/control/src/attempt.ts';
import {MemoryBucket} from '../study/direct-fixture.ts';

function files(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1));
}
function bucket(root: string): RecordStore {
  return {
    async list(prefix) {
      return {
        objects: files(root)
          .filter(key => key.startsWith(prefix))
          .map(key => ({key, size: statSync(join(root, key)).size})),
      };
    },
    async head(key) {
      const file = join(root, key);
      return existsSync(file) ? statSync(file).size : null;
    },
    async read(key, size) {
      const file = join(root, key);
      return existsSync(file) && statSync(file).size === size
        ? readFileSync(file, 'utf8')
        : null;
    },
    async create(key, text) {
      const file = join(root, key);
      if (existsSync(file)) return false;
      mkdirSync(dirname(file), {recursive: true});
      writeFileSync(file, text, {flag: 'wx'});
      return true;
    },
  };
}

async function runChain(
  env: Env,
  github: GitHubActions,
  gh: ReturnType<typeof fakeGitHub>,
  python: (
    action: string,
    value?: unknown,
  ) => {state: string; diagnostics: unknown},
  taskId: string,
) {
  const route = jobRoutes(env, github);
  async function post(path: string, body: unknown) {
    const response = await route(
      new Request('https://control.example.invalid' + path, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
    assert.equal(response.status, 200);
    return response.json() as Promise<Record<string, unknown>>;
  }
  await advance(env, github, taskId);

  for (let count = 0; count < 20; count++) {
    const run = [...gh.runs.values()].find(item => item.status !== 'completed');
    if (!run) break;

    const job = JSON.parse(run.job);
    const state = await post('/internal/jobs/state', {
      task_id: job.task_id,
      unit_id: job.unit_id,
      attempt: job.attempt,
      run_id: String(run.id),
      job_input_basis: await sha256(run.job),
    });
    const result = python('unit', {job: run.job, state});
    assert.equal(result.state, 'succeeded', JSON.stringify(result.diagnostics));
    if (job.unit_id === 'stage')
      assert.equal(
        (env.db as ReturnType<typeof localD1>).sqlite
          .prepare('SELECT COUNT(*) n FROM active_scope')
          .get()?.n,
        0,
      );
    const receipt = await post('/internal/jobs/result', {
      result,
      commit: gh.commit,
    });
    assert.equal(receipt.status, 'accepted', JSON.stringify(receipt));
    run.status = 'completed';
    run.conclusion = 'success';
  }
}

function pythonFixture(root: string) {
  return (action: string, value?: unknown) =>
    JSON.parse(
      execFileSync(
        'python3',
        ['tests/python/control_direct_fixture.py', root, action],
        {
          encoding: 'utf8',
          input: value === undefined ? undefined : JSON.stringify(value),
          env: {
            ...process.env,
            PYTHONPATH: [
              'services/maintenance/data-preparation/src',
              'packages/shared-python/src',
              'tests/python',
            ].join(delimiter),
          },
        },
      ),
    );
}

async function chainWorld(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'candidate-direct-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const python = pythonFixture(root);
  const recipes = python('init') as Record<string, Recipe>;
  const [acquire, build, correction] = Object.values(recipes);
  const db = localD1('target', join(root, 'data.db'));
  t.after(() => db.sqlite.close());
  const gh = fakeGitHub({recipes});
  const github = new GitHubActions(
    {repository: 'owner/app', token: 'synthetic-token'},
    gh.fetcher,
  );
  const records = bucket(join(root, 'inputs'));
  const env = {db, records, objects: bucket(join(root, 'serving'))};
  const owner = 'owner@example.invalid';

  const submit = async (request: TaskRequest) => {
    const created = await requestTask(db, owner, request, {
      github,
      objects: records,
    });
    assert.equal(created.status, 'created', JSON.stringify(created));
    if (created.status !== 'created') throw new Error('not created');
    await runChain(env, github, gh, python, created.task.id);
    const report = await taskReport(db, owner, created.task.id);
    assert.equal(report?.state, 'completed', JSON.stringify(report));
  };
  return {db, root, acquire, build, correction, submit};
}

function buildRequest(build: Recipe, acquire: Recipe): TaskRequest {
  return {
    request_key: 'empty-target',
    instruction: 'Rebuild the synthetic TAHOT book',
    steps: ['fetch', 'analyse', 'build', 'select'],
    extent: build.native_extent!,
    capabilities: build.capabilities!,
    inputs: build.task_inputs!,
    constraints: {fetch_recipe: acquire.id, recipe: build.id},
    decision_refs: build.task_inputs!.map(ref => ({
      kind: 'admission',
      subject: ref.id,
      ref: 'owner-decision:synthetic',
    })),
  };
}

async function assertStudy(db: ReturnType<typeof localD1>, root: string) {
  const serving = new MemoryBucket();
  const directory = join(root, 'serving');
  for (const key of files(directory))
    serving.objects.set(key, readFileSync(join(directory, key)));
  const batch = await study(
    {
      DATA_DB: db,
      PRIVATE_OBJECTS: serving,
      MAX_PAGE_BYTES: 65536,
      REQUEST_BYTES: 262144,
      MAX_D1_CALLS: 25,
      MAX_SUBREQUESTS: 40,
    },
    {mode: 'passage', references: ['Exod 1:1']},
  );
  assert.ok(
    (batch as Batch).evidence.some(item => item.kind === 'source_text'),
  );
}

for (const combined of [true, false])
  test(`Candidate empty target ordinary chain (${combined ? 'combined' : 'separate'} tasks)`, async t => {
    const {db, root, acquire, build, correction, submit} = await chainWorld(t);
    const request = buildRequest(build, acquire);
    assert.equal(
      db.sqlite.prepare('SELECT COUNT(*) n FROM source_component').get()?.n,
      0,
    );
    if (combined) await submit(request);
    else {
      await submit({
        ...request,
        request_key: 'fetch',
        steps: ['fetch'],
        extent: acquire.native_extent!,
        capabilities: [],
      });
      await submit({
        ...request,
        request_key: 'analyse',
        steps: ['analyse'],
        extent: acquire.native_extent!,
        capabilities: [],
        decision_refs: [],
      });
      await submit({
        ...request,
        request_key: 'build',
        steps: ['build', 'select'],
        decision_refs: [],
      });
    }
    assert.equal(
      db.sqlite.prepare('SELECT COUNT(*) n FROM control_original').get()?.n,
      1,
    );
    assert.equal(
      db.sqlite.prepare('SELECT COUNT(*) n FROM active_scope').get()?.n,
      1,
    );
    await assertStudy(db, root);
    if (combined) await checkedCorrection(db, root, correction, submit);
  });

async function checkedCorrection(
  db: ReturnType<typeof localD1>,
  root: string,
  recipe: Recipe,
  submit: (request: TaskRequest) => Promise<void>,
) {
  const job = db.sqlite
    .prepare(
      "SELECT result_json FROM control_job WHERE unit_id='shard' AND state='succeeded'",
    )
    .get() as {result_json: string};
  const prior = JSON.parse(job.result_json).output_refs[0];
  const object = JSON.parse(
    readFileSync(
      join(root, 'inputs', 'prepared/receipts', prior.sha256 + '.json'),
      'utf8',
    ),
  ).payload.shards[0] as {
    r2_key: string;
    header_length: number;
    sha256: string;
    chapter: string;
  };
  const before = db.sqlite
    .prepare('SELECT basis_digest FROM active_scope')
    .get()?.basis_digest;
  const body = readFileSync(join(root, 'serving', object.r2_key))
    .subarray(object.header_length)
    .toString('utf8')
    .replaceAll('H1234', 'H2223');
  const digest = await sha256(body);
  const ref = {
    artifact_id: 'receipt:' + digest.slice(0, 32),
    sha256: digest,
    byte_count: Buffer.byteLength(body),
  };
  await bucket(join(root, 'inputs')).create(
    'prepared/receipts/' + digest + '.json',
    body,
  );
  await submit({
    request_key: 'correct',
    instruction: 'Correct the synthetic chapter',
    steps: ['build', 'select'],
    extent: recipe.native_extent!,
    capabilities: recipe.capabilities!,
    inputs: [
      ...recipe.task_inputs!,
      {
        kind: 'artifact',
        id: ref.artifact_id,
        sha256: ref.sha256,
        byte_count: ref.byte_count,
      },
    ],
    constraints: {
      recipe: recipe.id,
      correction: {
        chapter: object.chapter,
        expected_sha256: object.sha256,
        body_ref: ref,
      },
    },
  });
  assert.notEqual(
    db.sqlite.prepare('SELECT basis_digest FROM active_scope').get()
      ?.basis_digest,
    before,
  );
}
