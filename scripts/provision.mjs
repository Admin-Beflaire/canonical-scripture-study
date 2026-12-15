import {
  DiagnosticError,
  httpFailure,
  runProcess,
  reportFailure,
} from './diagnostics.mjs';
import {verifyPrivateState} from './state-backend.mjs';
import {createHash} from 'node:crypto';
import {writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const {
  TARGET,
  INSTANCE,
  MODE,
  PLATFORM_CONFIG,
  GH_ADMIN_TOKEN,
  CLOUDFLARE_API_TOKEN,
  CLOUDFLARE_API_TOKEN_ID,
} = process.env;
let stage = 'validate';
let temp;
let providerMutationStarted = false;
let terraformApplied = false;
function mask(value) {
  if (typeof value === 'string' && value)
    console.log(
      '::add-mask::' +
        value
          .replaceAll('%', '%25')
          .replaceAll('\r', '%0D')
          .replaceAll('\n', '%0A'),
    );
}
async function request(
  url,
  token,
  options = {},
  operation = 'provider request',
) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  const payload =
    response.status === 204
      ? null
      : await response.json().catch(() => undefined);
  if (!response.ok || payload?.success === false) {
    const error = httpFailure(operation, response.status, payload);
    error.status = response.status;
    throw error;
  }
  if (response.status !== 204 && payload === undefined)
    throw new DiagnosticError(operation + ': invalid provider response', {
      httpStatus: response.status,
    });
  return payload;
}
async function mainPolicyId(repo, environment) {
  const policies = await request(
    'https://api.github.com/repos/' +
      repo +
      '/environments/' +
      environment +
      '/deployment-branch-policies',
    GH_ADMIN_TOKEN,
    {},
    'read protected environment branch policies',
  );
  const main = policies.branch_policies.filter(
    policy => policy.name === 'main' && policy.type === 'branch',
  );
  if (policies.total_count !== 1 || main.length !== 1)
    throw new DiagnosticError('Environment not protected');
  return main[0].id;
}
try {
  if (
    !['github', 'instance'].includes(TARGET) ||
    !['plan', 'apply'].includes(MODE) ||
    !/^[a-z][a-z0-9]{1,11}$/.test(INSTANCE ?? '')
  )
    throw new DiagnosticError('Invalid provisioning target, mode or instance');
  for (const key of [
    'PLATFORM_CONFIG',
    'GH_ADMIN_TOKEN',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_API_TOKEN_ID',
  ]) {
    if (!process.env[key])
      throw new DiagnosticError(
        'Missing required provisioning setting: ' + key,
      );
  }
  const config = JSON.parse(PLATFORM_CONFIG);
  // Protect private fields extracted from the structured secret, not public settings.
  for (const value of [
    config.design_repository,
    config.zone_name,
    config.access_team_domain,
    config.study_email,
    config.control_email,
    config.backup?.s3_endpoint,
    config.backup?.bucket,
    ...Object.values(config.instances ?? {}).flatMap(i => [
      i.study_hostname,
      i.control_hostname,
    ]),
  ])
    mask(value);
  if (
    config.application_repository !== process.env.GITHUB_REPOSITORY ||
    config.owner_login !== process.env.GITHUB_ACTOR ||
    !/^[a-f0-9]{32}$/.test(config.cloudflare_account_id)
  )
    throw new DiagnosticError('Identity mismatch');
  if (TARGET === 'instance' && !config.instances[INSTANCE])
    throw new DiagnosticError('Unknown instance');
  const cf =
    'https://api.cloudflare.com/client/v4/accounts/' +
    config.cloudflare_account_id;
  const gh = 'https://api.github.com/repos/';
  const secret = createHash('sha256')
    .update(CLOUDFLARE_API_TOKEN)
    .digest('hex');
  mask(secret);
  const env = {
    ...process.env,
    GITHUB_TOKEN: GH_ADMIN_TOKEN,
    AWS_ACCESS_KEY_ID: CLOUDFLARE_API_TOKEN_ID,
    AWS_SECRET_ACCESS_KEY: secret,
    TF_IN_AUTOMATION: '1',
    TF_VAR_config: JSON.stringify(config),
  };
  temp = mkdtempSync(join(tmpdir(), 'css-provision-'));
  const root = 'infra/terraform/' + TARGET;
  const tf = (...args) =>
    runProcess(
      'terraform ' + args[0],
      'terraform',
      ['-chdir=' + root, ...args],
      {env},
    );
  stage = 'resolve existing identities';
  const settings = [];
  if (TARGET === 'github') {
    for (const [repo, visibility] of [
      [config.application_repository, 'public'],
      [config.design_repository, 'private'],
    ]) {
      const current = await request(
        gh + repo,
        GH_ADMIN_TOKEN,
        {},
        'verify ' + visibility + ' repository identity',
      );
      if (
        current.full_name.toLowerCase() !== repo.toLowerCase() ||
        current.visibility !== visibility
      )
        throw new DiagnosticError('Repository mismatch');
      const retentionUrl =
        gh + repo + '/actions/permissions/artifact-and-log-retention';
      const retention = await request(
        retentionUrl,
        GH_ADMIN_TOKEN,
        {},
        'read log retention',
      );
      if (retention.days !== 30)
        settings.push({url: retentionUrl, body: {days: 30}, field: 'days'});
      const forkUrl =
        gh + repo + '/actions/permissions/fork-pr-contributor-approval';
      try {
        const fork = await request(
          forkUrl,
          GH_ADMIN_TOKEN,
          {},
          'read fork approval policy',
        );
        if (fork.approval_policy !== 'all_external_contributors')
          settings.push({
            url: forkUrl,
            body: {approval_policy: 'all_external_contributors'},
            field: 'approval_policy',
          });
      } catch (error) {
        if (visibility !== 'private' || error.status !== 422) throw error;
        console.log(
          'Private repository fork policy unavailable on current plan',
        );
      }
    }
    const ids = {};
    for (const name of ['provision', 'backup']) {
      ids[name] = await mainPolicyId(config.application_repository, name);
    }
    env.TF_VAR_main_policy_ids = JSON.stringify(ids);
  } else {
    const providers = await request(
      cf + '/access/identity_providers',
      CLOUDFLARE_API_TOKEN,
      {},
      'resolve Access identity provider',
    );
    const otp = providers.result.filter(p => p.type === 'onetimepin');
    if (!providers.success || otp.length !== 1)
      throw new DiagnosticError('OTP identity ambiguous');
    env.TF_VAR_otp_id = otp[0].id;
    env.TF_VAR_instance = INSTANCE;
    env.TF_VAR_deploy_main_policy_id = String(
      await mainPolicyId(config.application_repository, INSTANCE + '-deploy'),
    );
  }
  stage = 'state backend';
  const bucketUrl = cf + '/r2/buckets/css-tfstate';
  const bucket = await fetch(bucketUrl, {
    headers: {Authorization: 'Bearer ' + CLOUDFLARE_API_TOKEN},
  });
  // The authorized provisioning bootstrap precedes the first plan, even in plan mode.
  if (bucket.status === 404) {
    providerMutationStarted = true;
    await request(
      cf + '/r2/buckets',
      CLOUDFLARE_API_TOKEN,
      {method: 'POST', body: JSON.stringify({name: 'css-tfstate'})},
      'create state bucket',
    );
    const created = await request(
      bucketUrl,
      CLOUDFLARE_API_TOKEN,
      {},
      'verify created state bucket',
    );
    if (!created.success || created.result?.name !== 'css-tfstate')
      throw new DiagnosticError('State bucket verification failed');
  } else if (!bucket.ok)
    throw httpFailure(
      'read state bucket',
      bucket.status,
      await bucket.json().catch(() => undefined),
    );
  stage = 'verify private state backend';
  await verifyPrivateState(bucketUrl, (url, operation) =>
    request(url, CLOUDFLARE_API_TOKEN, {}, operation),
  );
  console.log('State bucket privacy verified');
  stage = 'terraform init';
  const key =
    TARGET === 'github'
      ? 'github.tfstate'
      : 'instance/' + INSTANCE + '.tfstate';
  const backend = join(temp, 'backend.hcl');
  writeFileSync(
    backend,
    'key = ' +
      JSON.stringify(key) +
      '\nendpoints = { s3 = ' +
      JSON.stringify(
        'https://' + config.cloudflare_account_id + '.r2.cloudflarestorage.com',
      ) +
      ' }\n',
    {mode: 0o600},
  );
  tf(
    'init',
    '-input=false',
    '-lockfile=readonly',
    '-backend-config=' + backend,
  );
  stage = 'terraform plan';
  const planPath = join(temp, 'plan');
  tf('plan', '-input=false', '-out=' + planPath);
  const plan = JSON.parse(tf('show', '-json', planPath));
  const counts = {create: 0, update: 0, delete: 0};
  for (const change of plan.resource_changes ?? []) {
    const actions = change.change.actions;
    if (
      actions.includes('delete') ||
      (change.type === 'github_repository' &&
        actions.includes('create') &&
        !change.change.importing)
    ) {
      // The address is from the checked-in Terraform declarations, not provider payloads.
      throw new DiagnosticError(
        'Destructive or recreating plan refused: ' + change.address,
      );
    }
    if (change.change.importing || actions.some(action => action !== 'no-op')) {
      console.log(
        change.address +
          ': ' +
          (change.change.importing ? 'import ' : '') +
          actions.join(', '),
      );
    }
    for (const action of actions) if (action in counts) counts[action]++;
  }
  console.log(
    JSON.stringify({...counts, repositorySettingChanges: settings.length}),
  );
  if (MODE === 'apply') {
    stage = 'terraform apply';
    providerMutationStarted = true;
    tf('apply', '-input=false', planPath);
    terraformApplied = true;
    console.log(
      'Terraform apply completed; verifying remaining repository settings',
    );
    stage = 'repository settings';
    for (const setting of settings) {
      await request(
        setting.url,
        GH_ADMIN_TOKEN,
        {method: 'PUT', body: JSON.stringify(setting.body)},
        'update ' + setting.field,
      );
      const readback = await request(
        setting.url,
        GH_ADMIN_TOKEN,
        {},
        'verify ' + setting.field,
      );
      if (readback[setting.field] !== setting.body[setting.field])
        throw new DiagnosticError('Setting verification failed');
    }
  }
  console.log('Provision ' + MODE + ' completed');
} catch (error) {
  reportFailure(
    'provision',
    stage,
    error,
    terraformApplied
      ? 'Terraform apply completed; later settings may be incomplete; reconcile readback'
      : providerMutationStarted
        ? 'provider change may be partial or uncertain; reconcile actual state before retry'
        : 'failed before provider mutation',
  );
} finally {
  if (temp) rmSync(temp, {recursive: true, force: true});
}
