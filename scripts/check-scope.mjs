import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {filesUnder} from './changed-scope.mjs';
import {DatabaseSync} from 'node:sqlite';

const run = (cmd, args, env = process.env) =>
  execFileSync(cmd, args, {stdio: 'inherit', env});
const scopes = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const path of scopes.workspaces) {
  const sources = filesUnder(path + '/src')
    .concat(filesUnder(path + '/test'))
    .filter(p => p.endsWith('.ts'));
  if (!sources.length) {
    console.log(path + ': source implementation not present');
    continue;
  }
  run('npm', ['run', 'typecheck', '--workspace', path]);
  run('npm', ['test', '--workspace', path]);
  if (path === 'preparation' && existsSync(path + '/src/run.ts'))
    run('npm', ['run', 'build', '--workspace', path]);
  if (path.startsWith('apps/') && existsSync(path + '/src/index.ts')) {
    const app = path.split('/')[1];
    const env = {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: '00000000000000000000000000000000',
      STUDY_HOSTNAME: 'study.example.invalid',
      CONTROL_HOSTNAME: 'control.example.invalid',
      ACCESS_TEAM_DOMAIN: 'example.cloudflareaccess.com',
      STUDY_ACCESS_AUD: '0'.repeat(64),
      CONTROL_ACCESS_AUD: '1'.repeat(64),
      CF_ACCESS_CLIENT_ID: 'test.access',
      TEXT_DB_ID: '00000000-0000-0000-0000-000000000001',
      SAIDS_DB_ID: '00000000-0000-0000-0000-000000000002',
      CONTROL_DB_ID: '00000000-0000-0000-0000-000000000003',
      CONTROL_APP_ID: '1',
      CONTROL_APP_INSTALLATION_ID: '1',
    };
    run('node', ['scripts/render-wrangler.mjs', app, 'test'], env);
    run('npx', [
      '--no-install',
      'wrangler',
      'deploy',
      '--dry-run',
      '--config',
      path + '/wrangler.deploy.jsonc',
    ]);
  }
}
for (const name of scopes.migrations) {
  const db = new DatabaseSync(':memory:');
  for (const migration of filesUnder('migrations/' + name).filter(p =>
    p.endsWith('.sql'),
  ))
    db.exec(readFileSync(migration, 'utf8'));
  db.close();
}
if (scopes.contract) run('node', ['scripts/check-data-contract.mjs']);
for (const root of scopes.terraform) {
  const dir = 'infra/terraform/' + root;
  run('terraform', ['-chdir=' + dir, 'fmt', '-check', '-recursive']);
  run('terraform', [
    '-chdir=' + dir,
    'init',
    '-backend=false',
    '-input=false',
    '-lockfile=readonly',
  ]);
  run('terraform', ['-chdir=' + dir, 'validate']);
}
