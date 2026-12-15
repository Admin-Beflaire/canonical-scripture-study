import {DiagnosticError, runProcess, reportFailure} from './diagnostics.mjs';
import {createHash} from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  statSync,
  appendFileSync,
} from 'node:fs';
import {join, relative} from 'node:path';
import {tmpdir} from 'node:os';
import {filesUnder} from './changed-scope.mjs';

const env = process.env;
let stage = 'validate';
let temp;
let uploadStarted = false;
let verifiedPair = false;
const run = (cmd, args, options = {}) =>
  runProcess(stage + ' (' + cmd + ')', cmd, args, options);
const sha = path => run('sha256sum', ['--', path]).split(/\s+/)[0];
try {
  if (!/^[a-z0-9-]{1,40}$/.test(env.MILESTONE ?? ''))
    throw new DiagnosticError('Invalid milestone');
  for (const key of [
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_API_TOKEN_ID',
    'GH_BACKUP_TOKEN',
    'DESIGN_REPOSITORY',
    'BACKUP_S3_ENDPOINT',
    'BACKUP_BUCKET',
    'BACKUP_AGE_RECIPIENT',
    'BACKUP_S3_KEY_ID',
    'BACKUP_S3_SECRET',
  ]) {
    if (!env[key])
      throw new DiagnosticError('Missing required backup setting: ' + key);
    if (!['CLOUDFLARE_ACCOUNT_ID', 'BACKUP_AGE_RECIPIENT'].includes(key))
      console.log('::add-mask::' + env[key]);
  }
  if (
    !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(env.DESIGN_REPOSITORY) ||
    !env.BACKUP_S3_ENDPOINT.startsWith('https://')
  )
    throw new DiagnosticError('Invalid configuration');
  temp = mkdtempSync(join(tmpdir(), 'css-backup-'));
  const content = join(temp, 'content');
  mkdirSync(content, {mode: 0o700});
  stage = 'repository bundles';
  const heads = {};
  for (const [name, repo] of [
    ['application', env.GITHUB_REPOSITORY],
    ['design', env.DESIGN_REPOSITORY],
  ]) {
    stage = 'bundle and verify ' + name + ' repository';
    const mirror = join(temp, name + '.git');
    const gitEnv = {...env};
    if (name === 'design') {
      const basic = Buffer.from(
        'x-access-token:' + env.GH_BACKUP_TOKEN,
      ).toString('base64');
      console.log('::add-mask::' + basic);
      Object.assign(gitEnv, {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + basic,
      });
    }
    run(
      'git',
      ['clone', '--mirror', 'https://github.com/' + repo + '.git', mirror],
      {env: gitEnv},
    );
    heads[name] = run('git', ['-C', mirror, 'rev-parse', 'HEAD']).trim();
    const bundle = join(content, name + '.bundle');
    run('git', ['-C', mirror, 'bundle', 'create', bundle, '--all']);
    run('git', ['-C', mirror, 'bundle', 'verify', bundle]);
    const restore = join(temp, name + '-restore.git');
    run('git', ['clone', '--mirror', bundle, restore]);
    run('git', ['-C', restore, 'fsck', '--full']);
    if (
      run('git', ['-C', mirror, 'show-ref']) !==
      run('git', ['-C', restore, 'show-ref'])
    )
      throw new DiagnosticError('Restored refs differ');
  }
  stage = 'copy R2 scope';
  const r2key = createHash('sha256')
    .update(env.CLOUDFLARE_API_TOKEN)
    .digest('hex');
  console.log('::add-mask::' + r2key);
  const r2Env = {
    ...env,
    AWS_ACCESS_KEY_ID: env.CLOUDFLARE_API_TOKEN_ID,
    AWS_SECRET_ACCESS_KEY: r2key,
    AWS_DEFAULT_REGION: 'auto',
  };
  const r2 = (...args) =>
    run(
      'aws',
      [
        '--endpoint-url',
        'https://' + env.CLOUDFLARE_ACCOUNT_ID + '.r2.cloudflarestorage.com',
        ...args,
      ],
      {env: r2Env},
    );
  const scope = join(content, 'r2', 'backup');
  mkdirSync(scope, {recursive: true});
  r2(
    's3',
    'sync',
    's3://css-prod-maintenance/backup/',
    scope,
    '--only-show-errors',
  );
  stage = 'coherence';
  // This checker emits only sanitized reason counts, never manifest content.
  run('node', ['scripts/check-backup-scope.mjs', join(content, 'r2')], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const objects = filesUnder(scope);
  const bytes = objects.reduce((sum, p) => sum + statSync(p).size, 0);
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(
    join(content, 'MANIFEST.json'),
    JSON.stringify(
      {date, milestone: env.MILESTONE, heads, objects: objects.length, bytes},
      null,
      2,
    ) + '\n',
  );
  writeFileSync(
    join(content, 'SHA256SUMS'),
    filesUnder(content)
      .map(p => sha(p) + '  ' + relative(content, p))
      .join('\n') + '\n',
  );
  stage = 'encrypt';
  const key =
    [date, env.MILESTONE, env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT].join('-') +
    '.tar.age';
  const archive = join(temp, key);
  const tar = join(temp, 'backup.tar');
  run('tar', ['-C', content, '-cf', tar, '.']);
  run('age', ['-r', env.BACKUP_AGE_RECIPIENT, '-o', archive, tar]);
  const digest = sha(archive);
  const b2Env = {
    ...env,
    AWS_ACCESS_KEY_ID: env.BACKUP_S3_KEY_ID,
    AWS_SECRET_ACCESS_KEY: env.BACKUP_S3_SECRET,
    AWS_DEFAULT_REGION: new URL(env.BACKUP_S3_ENDPOINT).hostname.split('.')[1],
  };
  const b2 = (...args) =>
    run('aws', ['--endpoint-url', env.BACKUP_S3_ENDPOINT, ...args], {
      env: b2Env,
    });
  const bucket = 's3://' + env.BACKUP_BUCKET + '/';
  const list = () =>
    JSON.parse(
      b2(
        's3api',
        'list-objects-v2',
        '--bucket',
        env.BACKUP_BUCKET,
        '--output',
        'json',
      ),
    ).Contents ?? [];
  stage = 'upload and readback';
  if (list().some(x => x.Key === key || x.Key === key + '.sha256'))
    throw new DiagnosticError('Backup key exists');
  uploadStarted = true;
  b2('s3', 'cp', archive, bucket + key, '--only-show-errors');
  stage = 'verify uploaded archive';
  const downloaded = join(temp, 'readback');
  b2('s3', 'cp', bucket + key, downloaded, '--only-show-errors');
  if (sha(downloaded) !== digest)
    throw new DiagnosticError('Readback mismatch');
  // The restoration workflow of the backed-up commit is stored unencrypted beside the archives,
  // so it survives the loss of both repositories; its pair is verified before the checksum object.
  stage = 'store restoration workflow';
  const restoreWorkflow = '.github/workflows/restore.yml';
  b2('s3', 'cp', restoreWorkflow, bucket + 'restore.yml', '--only-show-errors');
  const restoreReadback = join(temp, 'restore-readback.yml');
  b2('s3', 'cp', bucket + 'restore.yml', restoreReadback, '--only-show-errors');
  if (sha(restoreReadback) !== sha(restoreWorkflow))
    throw new DiagnosticError('Restoration workflow readback mismatch');
  const checksum = archive + '.sha256';
  writeFileSync(checksum, digest + '  ' + key + '\n');
  stage = 'publish verified checksum';
  b2('s3', 'cp', checksum, bucket + key + '.sha256', '--only-show-errors');
  stage = 'retention';
  const all = list();
  const keys = new Set(all.map(x => x.Key));
  const pattern = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,40}-\d+-\d+\.tar\.age$/;
  const pairs = all
    .filter(
      x =>
        x.Key.endsWith('.sha256') &&
        pattern.test(x.Key.slice(0, -7)) &&
        keys.has(x.Key.slice(0, -7)),
    )
    .sort((a, b) => Date.parse(b.LastModified) - Date.parse(a.LastModified));
  if (!pairs.some(x => x.Key === key + '.sha256'))
    throw new DiagnosticError('Verified pair not visible');
  verifiedPair = true;
  for (const pair of pairs.slice(3)) {
    b2('s3', 'rm', bucket + pair.Key, '--only-show-errors');
    b2('s3', 'rm', bucket + pair.Key.slice(0, -7), '--only-show-errors');
  }
  for (const object of all.filter(
    x => pattern.test(x.Key) && !keys.has(x.Key + '.sha256'),
  ))
    b2('s3', 'rm', bucket + object.Key, '--only-show-errors');
  const total = list().reduce((sum, x) => sum + x.Size, 0);
  const summary =
    'Milestone: ' +
    env.MILESTONE +
    '\nArchive bytes: ' +
    statSync(archive).size +
    '\nObjects: ' +
    objects.length +
    '\nBackups retained: ' +
    Math.min(pairs.length, 3) +
    '\nDestination bytes: ' +
    total +
    '\nverified\n';
  appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  console.log(summary);
} catch (error) {
  reportFailure(
    'backup',
    stage,
    error,
    verifiedPair
      ? 'verified pair exists; retention or final readback may be incomplete'
      : uploadStarted
        ? 'upload or verification may be partial; reconcile destination before retry'
        : 'failed before backup destination mutation',
  );
} finally {
  if (temp) rmSync(temp, {recursive: true, force: true});
}
