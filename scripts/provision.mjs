import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const {TARGET, INSTANCE, MODE, PLATFORM_CONFIG, GH_ADMIN_TOKEN, CLOUDFLARE_API_TOKEN, CLOUDFLARE_API_TOKEN_ID} = process.env;
let stage = 'validate';
let temp;
function mask(value) {
  if (typeof value === 'string' && value) console.log('::add-mask::' + value.replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A'));
  else if (value && typeof value === 'object') Object.values(value).forEach(mask);
}
async function request(url, token, options = {}) {
  const response = await fetch(url, {...options, headers:{Authorization:'Bearer ' + token, Accept:'application/json','Content-Type':'application/json',...options.headers}});
  if (!response.ok) {
    const error = new Error('Provider request failed');
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}
async function mainPolicyId(repo, environment) {
  const policies = await request('https://api.github.com/repos/' + repo + '/environments/' + environment + '/deployment-branch-policies', GH_ADMIN_TOKEN);
  const main = policies.branch_policies.filter(policy => policy.name === 'main' && policy.type === 'branch');
  if (policies.total_count !== 1 || main.length !== 1) throw new Error('Environment not protected');
  return main[0].id;
}
try {
  if (!['github','instance'].includes(TARGET) || !['plan','apply'].includes(MODE) || !/^[a-z][a-z0-9]{1,11}$/.test(INSTANCE ?? '') || !GH_ADMIN_TOKEN || !CLOUDFLARE_API_TOKEN || !CLOUDFLARE_API_TOKEN_ID) throw new Error('Invalid inputs');
  const config = JSON.parse(PLATFORM_CONFIG);
  mask(config);
  if (config.application_repository !== process.env.GITHUB_REPOSITORY || config.owner_login !== process.env.GITHUB_ACTOR || !/^[a-f0-9]{32}$/.test(config.cloudflare_account_id)) throw new Error('Identity mismatch');
  if (TARGET === 'instance' && !config.instances[INSTANCE]) throw new Error('Unknown instance');
  const cf = 'https://api.cloudflare.com/client/v4/accounts/' + config.cloudflare_account_id;
  const gh = 'https://api.github.com/repos/';
  const secret = createHash('sha256').update(CLOUDFLARE_API_TOKEN).digest('hex');
  mask(secret);
  const env = {...process.env, GITHUB_TOKEN: GH_ADMIN_TOKEN, AWS_ACCESS_KEY_ID:CLOUDFLARE_API_TOKEN_ID, AWS_SECRET_ACCESS_KEY:secret, TF_IN_AUTOMATION:'1', TF_VAR_config:JSON.stringify(config)};
  temp = mkdtempSync(join(tmpdir(),'css-provision-'));
  const root = 'infra/terraform/' + TARGET;
  const tf = (...args) => execFileSync('terraform',['-chdir=' + root,...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024});
  stage = 'resolve existing identities';
  const settings = [];
  if (TARGET === 'github') {
    for (const [repo, visibility] of [[config.application_repository,'public'],[config.design_repository,'private']]) {
      const current = await request(gh + repo, GH_ADMIN_TOKEN);
      if (current.full_name.toLowerCase() !== repo.toLowerCase() || current.visibility !== visibility) throw new Error('Repository mismatch');
      const retentionUrl = gh + repo + '/actions/permissions/artifact-and-log-retention';
      const retention = await request(retentionUrl, GH_ADMIN_TOKEN);
      if (retention.days !== 30) settings.push({url:retentionUrl, body:{days:30}, field:'days'});
      const forkUrl = gh + repo + '/actions/permissions/fork-pr-contributor-approval';
      try {
        const fork = await request(forkUrl, GH_ADMIN_TOKEN);
        if (fork.approval_policy !== 'all_external_contributors') settings.push({url:forkUrl, body:{approval_policy:'all_external_contributors'}, field:'approval_policy'});
      } catch (error) {
        if (visibility !== 'private' || error.status !== 422) throw error;
        console.log('Private repository fork policy unavailable on current plan');
      }
    }
    const ids = {};
    for (const name of ['provision','backup']) {
      ids[name] = await mainPolicyId(config.application_repository, name);
    }
    env.TF_VAR_main_policy_ids = JSON.stringify(ids);
  } else {
    const providers = await request(cf + '/access/identity_providers',CLOUDFLARE_API_TOKEN);
    const otp = providers.result.filter(p => p.type === 'onetimepin');
    if (!providers.success || otp.length !== 1) throw new Error('OTP identity ambiguous');
    env.TF_VAR_otp_id = otp[0].id;
    env.TF_VAR_instance = INSTANCE;
    env.TF_VAR_deploy_main_policy_id = String(await mainPolicyId(config.application_repository, INSTANCE + '-deploy'));
  }
  stage = 'state backend';
  const bucketUrl = cf + '/r2/buckets/css-tfstate';
  const bucket = await fetch(bucketUrl,{headers:{Authorization:'Bearer ' + CLOUDFLARE_API_TOKEN}});
  // The authorized provisioning bootstrap precedes the first plan, even in plan mode.
  if (bucket.status === 404) {
    await request(cf + '/r2/buckets',CLOUDFLARE_API_TOKEN,{method:'POST',body:JSON.stringify({name:'css-tfstate'})});
    const created = await request(bucketUrl, CLOUDFLARE_API_TOKEN);
    if (!created.success || created.result?.name !== 'css-tfstate') throw new Error('State bucket verification failed');
  } else if (!bucket.ok) throw new Error('State bucket unavailable');
  const key = TARGET === 'github' ? 'github.tfstate' : 'instance/' + INSTANCE + '.tfstate';
  const backend = join(temp,'backend.hcl');
  writeFileSync(backend,'key = ' + JSON.stringify(key) + '\nendpoints = { s3 = ' + JSON.stringify('https://' + config.cloudflare_account_id + '.r2.cloudflarestorage.com') + ' }\n',{mode:0o600});
  tf('init','-input=false','-lockfile=readonly','-backend-config=' + backend);
  stage = 'terraform plan';
  const planPath = join(temp,'plan');
  tf('plan','-input=false','-out=' + planPath);
  const plan = JSON.parse(tf('show','-json',planPath));
  const counts = {create:0,update:0,delete:0};
  for (const change of plan.resource_changes ?? []) {
    const actions = change.change.actions;
    if (actions.includes('delete') || (change.type === 'github_repository' && actions.includes('create') && !change.change.importing)) throw new Error('Destructive or recreating plan refused');
    if (change.change.importing || actions.some(action => action !== 'no-op')) {
      console.log(change.address + ': ' + (change.change.importing ? 'import ' : '') + actions.join(', '));
    }
    for (const action of actions) if (action in counts) counts[action]++;
  }
  console.log(JSON.stringify({...counts, repositorySettingChanges:settings.length}));
  if (MODE === 'apply') {
    stage = 'terraform apply';
    tf('apply','-input=false',planPath);
    stage = 'repository settings';
    for (const setting of settings) {
      await request(setting.url, GH_ADMIN_TOKEN, {method:'PUT',body:JSON.stringify(setting.body)});
      const readback = await request(setting.url, GH_ADMIN_TOKEN);
      if (readback[setting.field] !== setting.body[setting.field]) throw new Error('Setting verification failed');
    }
  }
  console.log('Provision ' + MODE + ' completed');
} catch {
  console.error('Provision failed at ' + stage);
  process.exitCode = 1;
} finally {
  if (temp) rmSync(temp,{recursive:true,force:true});
}
