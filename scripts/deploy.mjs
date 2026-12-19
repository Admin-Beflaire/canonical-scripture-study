import {DiagnosticError, runProcess, reportFailure} from './diagnostics.mjs';
import {createHash} from 'node:crypto';
import {readFileSync, existsSync} from 'node:fs';
import {appendFileSync} from 'node:fs';
import {basename} from 'node:path';
import {filesUnder} from './changed-scope.mjs';

const {APPLICATION: app, INSTANCE: instance} = process.env;
let stage = 'validate';
let mutationStarted = false;
let activated = false;
const run = (cmd, args) => runProcess(stage, cmd, args);
try {
  if (
    !['study', 'control'].includes(app) ||
    !/^[a-z][a-z0-9]{1,11}$/.test(instance ?? '') ||
    !existsSync('apps/' + app + '/src/index.ts')
  )
    throw new DiagnosticError('Invalid deployment');
  for (const key of [
    'ACCESS_TEAM_DOMAIN',
    'STUDY_HOSTNAME',
    'CONTROL_HOSTNAME',
    'CF_ACCESS_CLIENT_ID',
    'CF_ACCESS_CLIENT_SECRET',
    'CLOUDFLARE_API_TOKEN',
  ]) {
    if (!process.env[key])
      throw new DiagnosticError('Missing required deployment setting: ' + key);
    console.log('::add-mask::' + process.env[key]);
  }
  const dbs = app === 'study' ? ['text', 'saids'] : ['control'];
  const heads = dbs.map(db =>
    filesUnder('migrations/' + db)
      .filter(p => p.endsWith('.sql'))
      .map(file => basename(file))
      .at(-1),
  );
  if (heads.some(h => !h)) throw new DiagnosticError('Migrations missing');
  const commit = run('git', ['rev-parse', 'HEAD']).trim();
  const registry =
    app === 'control'
      ? createHash('sha256')
          .update(readFileSync('apps/control/src/registry.ts'))
          .digest('hex')
          .slice(0, 16)
      : '';
  stage = 'render';
  runProcess(stage, 'node', ['scripts/render-wrangler.mjs', app, instance], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const config = 'apps/' + app + '/wrangler.deploy.jsonc';
  const wrangler = (...args) =>
    run('npx', ['--no-install', 'wrangler', ...args, '--config', config]);
  for (const [i, db] of dbs.entries()) {
    stage = 'migrations ' + db;
    const binding = db.toUpperCase() + '_DB';
    mutationStarted = true;
    stage = 'apply migrations ' + db;
    wrangler('d1', 'migrations', 'apply', binding, '--remote');
    stage = 'verify migrations ' + db;
    const pending = wrangler('d1', 'migrations', 'list', binding, '--remote');
    if (!/no migrations to apply/i.test(pending))
      throw new DiagnosticError('Pending migration');
    const result = JSON.parse(
      wrangler(
        'd1',
        'execute',
        binding,
        '--remote',
        '--json',
        '--command',
        'SELECT max(name) AS head FROM d1_migrations',
      ),
    );
    if (result[0]?.results?.[0]?.head !== heads[i])
      throw new DiagnosticError('Migration head mismatch');
  }
  const message =
    'commit ' +
    commit +
    (app === 'study'
      ? ' text ' + heads[0] + ' saids ' + heads[1]
      : ' control ' + heads[0] + ' registry ' + registry);
  stage = 'deploy';
  wrangler('deploy', '--message', message);
  activated = true;
  stage = 'version verification';
  const status = JSON.parse(wrangler('deployments', 'status', '--json'));
  const deployment = Array.isArray(status) ? status[0] : status;
  const active = deployment.versions?.filter(v => v.percentage === 100) ?? [];
  if (active.length !== 1 || deployment.versions.length !== 1)
    throw new DiagnosticError('Active version ambiguous');
  const id = active[0].version_id;
  const version = JSON.parse(wrangler('versions', 'view', id, '--json'));
  if (version.annotations?.['workers/message'] !== message)
    throw new DiagnosticError('Version message mismatch');
  stage = 'protected connection';
  runProcess(stage, 'node', ['scripts/check-connection.mjs', app], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    'Application: ' +
      app +
      '\nInstance: ' +
      instance +
      '\nWorker version: ' +
      id +
      '\nVerified\n',
  );
  console.log('Deployment verified');
} catch (error) {
  reportFailure(
    'deploy',
    stage,
    error,
    activated
      ? 'deployment returned success; active version or connection may be unverified; reconcile before retry'
      : mutationStarted
        ? 'migration or deployment may be partial or uncertain; reconcile applied heads and active version'
        : 'failed before provider mutation',
  );
}
