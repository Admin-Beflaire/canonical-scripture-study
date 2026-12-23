/** `run.js`: claim the task, run its steps and write the results (Preparation §2.2). */
import {existsSync, readFileSync} from 'node:fs';
import {database} from './clients/d1.ts';
import {upstream} from './clients/http.ts';
import {r2Bucket, r2Client} from './clients/r2.ts';
import {loadLicences} from './common/licences.ts';
import {sha256} from './common/keys.ts';
import {counted} from './common/objects.ts';
import {NRSVA} from './common/nrsva.ts';
import {ARTICLE_REPOSITORY} from './config.ts';
import {newCounters} from './context.ts';
import type {Context} from './context.ts';
import {required, EnvError} from './env.ts';
import {HANDLERS} from './handlers.ts';
import {MODULES} from './modules.ts';
import {executeTask} from './runner.ts';

/** `dist/run.js` and `src/run.ts` both sit two levels below the checkout root. */
const COLLECTION = new URL('../../collection/', import.meta.url);

async function main(): Promise<number> {
  const env = required([
    'TASK_ID',
    'INSTANCE',
    'GITHUB_RUN_ID',
    'GITHUB_RUN_ATTEMPT',
    'GITHUB_SHA',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_API_TOKEN_ID',
    'TEXT_DB_ID',
    'SAIDS_DB_ID',
    'CONTROL_DB_ID',
  ]);
  // Needed only to acquire the God's Character article; other tasks run without it.
  const articleToken = process.env.ARTICLE_READ_TOKEN ?? '';
  const cf = {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    token: env.CLOUDFLARE_API_TOKEN,
  };
  // Task-record statements outside a step count nowhere.
  const sink = newCounters();
  let counters = sink;
  const current = () => counters;
  const client = r2Client({
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    tokenId: env.CLOUDFLARE_API_TOKEN_ID,
    token: env.CLOUDFLARE_API_TOKEN,
  });
  const shared = {
    instance: env.INSTANCE,
    commit: env.GITHUB_SHA,
    task: env.TASK_ID,
    now: () => new Date(),
    evidence: counted(
      r2Bucket(client, `css-${env.INSTANCE}-evidence`),
      current,
    ),
    maintenance: counted(
      r2Bucket(client, `css-${env.INSTANCE}-maintenance`),
      current,
    ),
    text: database(cf, env.TEXT_DB_ID, current),
    saids: database(cf, env.SAIDS_DB_ID, current),
    fetch: upstream(undefined, undefined, {
      prefix: ARTICLE_REPOSITORY,
      token: articleToken,
    }),
    modules: MODULES,
    licences: loadLicences(new URL('licences/', COLLECTION)),
    divisionFile: (division: string) => {
      const file = new URL(`divisions/${division}.ndjson`, COLLECTION);
      return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
    },
    list: NRSVA,
  };
  const outcome = await executeTask({
    control: database(cf, env.CONTROL_DB_ID, () => sink),
    run: {
      task: env.TASK_ID,
      instance: env.INSTANCE,
      runId: Number(env.GITHUB_RUN_ID),
      attempt: Number(env.GITHUB_RUN_ATTEMPT),
    },
    commit: env.GITHUB_SHA,
    handlers: HANDLERS,
    context(cutoff, stepCounters, room): Context {
      counters = stepCounters;
      return {...shared, cutoff, counters: stepCounters, room};
    },
    now: () => new Date(),
    log: line => console.log(line),
    // The provider tokens, and the R2 secret derived from the Cloudflare token.
    secrets: [
      articleToken,
      env.CLOUDFLARE_API_TOKEN,
      sha256(new TextEncoder().encode(env.CLOUDFLARE_API_TOKEN)),
    ],
  });
  return outcome === 'done' ? 0 : 1;
}

main().then(
  code => process.exit(code),
  error => {
    console.log(
      `failed: ${error instanceof EnvError ? error.message : 'internal error before the first step'}`,
    );
    process.exit(1);
  },
);
