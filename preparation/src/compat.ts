/** `compat.js`: run by `prepare.yml` before `run.js`; exits 0 only when compatible. */
import {cloudflare, database} from './clients/d1.ts';
import {compatibility, readActiveVersion} from './compatibility.ts';
import {newCounters} from './context.ts';
import {required} from './env.ts';
import {OpError} from './errors.ts';

async function main(): Promise<number> {
  const env = required([
    'INSTANCE',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'TEXT_DB_ID',
    'SAIDS_DB_ID',
    'CONTROL_DB_ID',
  ]);
  const cf = {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    token: env.CLOUDFLARE_API_TOKEN,
  };
  const counters = newCounters();
  const mismatches = await compatibility({
    instance: env.INSTANCE,
    ids: env,
    activeVersion: script =>
      readActiveVersion((what, path) => cloudflare(cf, what, path), script),
    database: id => database(cf, id, () => counters),
    root: process.cwd(),
  });
  if (mismatches.length) {
    console.log(`incompatible: ${mismatches.join('; ')}`);
    return 1;
  }
  console.log('compatible');
  return 0;
}

main().then(
  code => process.exit(code),
  error => {
    console.log(
      `incompatible: ${error instanceof OpError ? error.message : 'compatibility could not be read'}`,
    );
    process.exit(1);
  },
);
