import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {selectScopes} from './changed-scope.mjs';

test('workspace scope follows reverse dependency edges; docs do not select runtime checks', () => {
  const workspaces = [
    {path: 'packages/contracts', name: 'contracts', dependencies: []},
    {path: 'apps/study', name: 'study', dependencies: ['contracts']},
    {path: 'apps/control', name: 'control', dependencies: []},
  ];
  assert.deepEqual(
    selectScopes(['packages/contracts/src/data/a.ts'], workspaces).workspaces,
    ['packages/contracts', 'apps/study'],
  );
  assert.deepEqual(selectScopes(['README.md'], workspaces).workspaces, []);
  assert.equal(
    selectScopes(['migrations/text/0001.sql'], workspaces).contract,
    true,
  );
});
test('PR checks are read only and privileged workflows are manual and actor guarded', () => {
  const checks = readFileSync('.github/workflows/checks.yml', 'utf8');
  assert.match(checks, /pull_request:/);
  assert.match(checks, /contents: read/);
  assert.doesNotMatch(
    checks,
    /secrets\.|pull_request_target|environment:|contents: write/,
  );
  for (const name of ['provision', 'deploy', 'prepare', 'backup', 'restore']) {
    const yaml = readFileSync('.github/workflows/' + name + '.yml', 'utf8');
    assert.match(yaml, /workflow_dispatch:/);
    assert.match(yaml, /github\.actor.*github\.triggering_actor/);
    assert.match(yaml, /refs\/heads\/main/);
    // Restoration writes only into clean targets and needs no instance queue.
    if (name !== 'restore') assert.match(yaml, /queue: max/);
    assert.doesNotMatch(
      yaml,
      /pull_request:|push:|contents: write|cancel-in-progress/,
    );
  }
});

test('scope selection includes only changed Terraform root or database', () => {
  const scopes = selectScopes(
    ['infra/terraform/instance/main.tf', 'migrations/control/0001.sql'],
    [],
  );
  assert.deepEqual(scopes.terraform, ['instance']);
  assert.deepEqual(scopes.migrations, ['control']);
  assert.equal(scopes.contract, false);
});

test('private configuration is masked by environment secrets from step startup', () => {
  const cases = [
    [
      'deploy',
      'infra/terraform/instance/main.tf',
      ['ACCESS_TEAM_DOMAIN', 'STUDY_HOSTNAME', 'CONTROL_HOSTNAME'],
    ],
    [
      'backup',
      'infra/terraform/github/main.tf',
      ['DESIGN_REPOSITORY', 'BACKUP_S3_ENDPOINT', 'BACKUP_BUCKET'],
    ],
  ];
  for (const [workflow, root, names] of cases) {
    const yaml = readFileSync('.github/workflows/' + workflow + '.yml', 'utf8');
    const tf = readFileSync(root, 'utf8');
    for (const name of names) {
      assert.ok(yaml.includes(name + ': ${{ secrets.' + name + ' }}'));
      assert.ok(!yaml.includes('vars.' + name));
      assert.ok(!tf.includes(name));
    }
  }
});

test('Actions variable names avoid the reserved GITHUB_ prefix', () => {
  for (const root of ['github', 'instance'])
    assert.doesNotMatch(
      readFileSync('infra/terraform/' + root + '/main.tf', 'utf8'),
      /^\s+GITHUB_\w*\s*=/m,
    );
  for (const workflow of [
    'provision',
    'deploy',
    'prepare',
    'backup',
    'restore',
  ])
    assert.doesNotMatch(
      readFileSync('.github/workflows/' + workflow + '.yml', 'utf8'),
      /vars\.GITHUB_/,
    );
});

test('backups are plain tar archives with one archive key format', () => {
  const backup = readFileSync('scripts/backup.mjs', 'utf8');
  const restore = readFileSync('.github/workflows/restore.yml', 'utf8');
  for (const text of [
    backup,
    restore,
    readFileSync('.github/workflows/backup.yml', 'utf8'),
    readFileSync('infra/terraform/github/main.tf', 'utf8'),
  ])
    assert.doesNotMatch(text, /\bage\b|AGE_|age_recipient/);
  assert.ok(backup.includes("'.tar';"));
  assert.ok(backup.includes(String.raw`-\d+-\d+\.tar$/`));
  assert.equal(restore.split(String.raw`[0-9]+-[0-9]+\.tar$`).length - 1, 2);
});

test('each Access application admits only its own login', () => {
  for (const root of ['github', 'instance']) {
    const config = readFileSync(
      'infra/terraform/' + root + '/config.tf',
      'utf8',
    );
    assert.match(config, /study_email\s*=\s*string/);
    assert.match(config, /control_email\s*=\s*string/);
    assert.doesNotMatch(config, /owner_email/);
  }
  const main = readFileSync('infra/terraform/instance/main.tf', 'utf8');
  assert.match(
    main,
    /policy" "login"[^}]*for_each\s*=\s*toset\(\["study", "control"\]\)/s,
  );
  assert.match(main, /policy\.login\[each\.key\]\.id/);
});

test('Access applications name their hostname only as a destination', () => {
  const main = readFileSync('infra/terraform/instance/main.tf', 'utf8');
  const app = main.match(
    /resource "cloudflare_zero_trust_access_application" "app" \{.*?\n\}/s,
  )[0];
  assert.match(app, /destinations\s*=\s*\[\{ type = "public"/);
  assert.doesNotMatch(app, /^\s+domain\s*=/m);
});

test('backup scope check stops on a prepared set that differs from its accepted digest', () => {
  const root = mkdtempSync(join(tmpdir(), 'scope-'));
  try {
    const source = join(root, 'backup/sources/example');
    mkdirSync(join(source, 'prepared'), {recursive: true});
    writeFileSync(join(source, 'prepared/a.json'), '{}');
    const digest = createHash('sha256')
      .update('a.json ' + createHash('md5').update('{}').digest('hex') + '\n')
      .digest('hex');
    const check = accepted => {
      writeFileSync(
        join(source, 'manifest.json'),
        JSON.stringify({
          valuable: true,
          inputs: [],
          basis: [],
          accepted: {prepared: accepted},
        }),
      );
      return spawnSync(
        process.execPath,
        ['scripts/check-backup-scope.mjs', root],
        {encoding: 'utf8'},
      );
    };
    assert.equal(check(digest).status, 0);
    const failed = check('0'.repeat(64));
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /incoherent 1/);
    assert.deepEqual(
      JSON.parse(failed.stdout.split('\n')[1]).coherenceFailures,
      [{source: 'example', reason: 'Prepared mismatch'}],
    );
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
