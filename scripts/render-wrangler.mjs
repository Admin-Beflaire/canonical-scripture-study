import {readFileSync, writeFileSync} from 'node:fs';
import {DiagnosticError, reportFailure} from './diagnostics.mjs';
try {
  const [app, instance] = process.argv.slice(2);
  if (
    !['study', 'control'].includes(app) ||
    !/^[a-z][a-z0-9]{1,11}$/.test(instance ?? '')
  )
    throw new DiagnosticError('Invalid target');
  const required = key => {
    const value = process.env[key];
    if (!value) throw new DiagnosticError('Missing configuration: ' + key);
    return value;
  };
  const prefix = 'css-' + instance;
  const config = JSON.parse(
    readFileSync('apps/' + app + '/wrangler.jsonc', 'utf8'),
  );
  const dbs = app === 'study' ? ['text', 'saids'] : ['control'];
  Object.assign(config, {
    name: prefix + '-' + app,
    account_id: required('CLOUDFLARE_ACCOUNT_ID'),
    routes: [
      {pattern: required(app.toUpperCase() + '_HOSTNAME'), custom_domain: true},
    ],
    vars: {
      INSTANCE: instance,
      ACCESS_TEAM_DOMAIN: required('ACCESS_TEAM_DOMAIN'),
      ACCESS_AUD: required(app.toUpperCase() + '_ACCESS_AUD'),
      CHECK_CLIENT_ID: required('CF_ACCESS_CLIENT_ID'),
      ...(app === 'control'
        ? {
            GITHUB_REPOSITORY: required('GITHUB_REPOSITORY'),
            GITHUB_APP_ID: required('CONTROL_APP_ID'),
            GITHUB_APP_INSTALLATION_ID: required('CONTROL_APP_INSTALLATION_ID'),
          }
        : {}),
    },
    d1_databases: dbs.map(db => ({
      binding: db.toUpperCase() + '_DB',
      database_name: prefix + '-' + db,
      database_id: required(db.toUpperCase() + '_DB_ID'),
      migrations_dir: '../../migrations/' + db,
    })),
    r2_buckets: [
      {
        binding: app === 'study' ? 'EVIDENCE' : 'MAINTENANCE',
        bucket_name: prefix + (app === 'study' ? '-evidence' : '-maintenance'),
      },
    ],
  });
  writeFileSync(
    'apps/' + app + '/wrangler.deploy.jsonc',
    JSON.stringify(config, null, 2) + '\n',
    {mode: 0o600},
  );
} catch (error) {
  reportFailure('render', 'render Wrangler configuration', error);
}
