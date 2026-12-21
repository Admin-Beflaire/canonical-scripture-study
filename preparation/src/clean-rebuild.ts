/** One-time release reset before the text and saids 0004 migrations. */
import {appliedHead} from '@css/control/tasks';
import {database} from './clients/d1.ts';
import {r2Bucket, r2Client} from './clients/r2.ts';
import {readAllManifests, writeManifest} from './common/manifest.ts';
import {deletePrefix} from './common/objects.ts';
import {newCounters, type Context} from './context.ts';
import {EnvError, required} from './env.ts';
import {OpError} from './errors.ts';

type ResetStores = Pick<
  Context,
  'evidence' | 'maintenance' | 'text' | 'saids' | 'now' | 'counters'
>;

/** Called while the instance's data queue is held, before either schema migration. */
export async function clearGeneratedEvidence(ctx: ResetStores) {
  const manifests = await readAllManifests(ctx);
  // Withdraw the whole generated catalogue, including rows with no surviving manifest.
  await ctx.text.write('DELETE FROM source', []);
  await ctx.saids.write('DELETE FROM source', []);
  for (const manifest of manifests)
    await writeManifest(
      ctx,
      {...manifest, acceptance: null, indexed: null},
      manifest,
    );

  // The SQL migrations clear the generated retrieval indexes. Keep all other R2 prefixes.
  for (const prefix of ['text/', 'art/', 'rel/'])
    await deletePrefix(ctx, ctx.evidence, prefix);
}

async function main() {
  const env = required([
    'INSTANCE',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_API_TOKEN_ID',
    'TEXT_DB_ID',
    'SAIDS_DB_ID',
  ]);
  if (process.argv[2] !== env.INSTANCE)
    throw new EnvError('Specify the authorized instance as the argument');
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  const counters = newCounters();
  const text = database({accountId, token}, env.TEXT_DB_ID, () => counters);
  const saids = database({accountId, token}, env.SAIDS_DB_ID, () => counters);
  const prior = '0003_entry_key_export.sql';
  if (
    (await appliedHead(text)) !== prior ||
    (await appliedHead(saids)) !== prior
  )
    throw new EnvError(
      'The reset requires both databases at the pre-rebuild migration head',
    );

  const client = r2Client({
    accountId,
    token,
    tokenId: env.CLOUDFLARE_API_TOKEN_ID,
  });
  await clearGeneratedEvidence({
    text,
    saids,
    evidence: r2Bucket(client, `css-${env.INSTANCE}-evidence`),
    maintenance: r2Bucket(client, `css-${env.INSTANCE}-maintenance`),
    now: () => new Date(),
    counters,
  });
  console.log(
    `Generated evidence cleared: ${counters.objects.deleted} objects`,
  );
}

if (import.meta.main)
  main().catch(error => {
    console.error(
      error instanceof EnvError ||
        (error instanceof OpError && error.code === 'provider')
        ? error.message
        : 'Clean rebuild reset interrupted; verify state before reissuing',
    );
    process.exitCode = 1;
  });
