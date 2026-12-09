import test from 'node:test';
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
} from '../../services/maintenance/control/src/tasks.ts';
import {advance} from '../../services/maintenance/control/src/progress.ts';
import {jobRoutes} from '../../services/maintenance/control/src/jobs.ts';
import {sha256} from '../../services/maintenance/control/src/d1.ts';
import type {Recipe} from '../../services/maintenance/control/src/contracts.ts';
import type {RecordStore} from '../../services/maintenance/control/src/store.ts';
import {study} from '../../services/study/src/coordinator.ts';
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

test('ordinary Candidate chain registers, analyses, stages, checks, publishes and reads from an empty target', async t => {
  const root = mkdtempSync(join(tmpdir(), 'candidate-direct-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const python = (action: string, value?: unknown) =>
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
  const recipes = python('init') as Record<string, Recipe>;
  const [acquire, build] = Object.values(recipes);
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
  const created = await requestTask(db, owner, {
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
  });
  assert.equal(created.status, 'created');
  if (created.status !== 'created') throw new Error('not created');
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) n FROM source_component').get()?.n,
    0,
  );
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
  await advance(env, github, created.task.id);
  const seen = new Set<number>();
  for (let count = 0; count < 20; count++) {
    const run = [...gh.runs.values()].find(item => !seen.has(item.id));
    if (!run) break;
    seen.add(run.id);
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
        db.sqlite.prepare('SELECT COUNT(*) n FROM active_scope').get()?.n,
        0,
      );
    const receipt = await post('/internal/jobs/result', {
      result,
      commit: gh.commit,
    });
    assert.equal(receipt.status, 'accepted', JSON.stringify(receipt));
  }
  const report = await taskReport(db, owner, created.task.id);
  assert.equal(report?.state, 'completed', JSON.stringify(report));
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) n FROM control_original').get()?.n,
    1,
  );
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) n FROM active_scope').get()?.n,
    1,
  );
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
  assert.ok(batch.evidence.some(item => item.kind === 'source_text'));
});
