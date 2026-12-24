/**
 * The Worker in the Workers runtime: the bundle Wrangler builds from the
 * Study configuration, with the guidance as text modules, runs in
 * workerd with local D1 and R2 holding the same prepared collection, and every
 * tool, followed through `next`, returns exactly what the Node path returns.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {DatabaseSync} from 'node:sqlite';
import {exportJWK, generateKeyPair, SignJWT} from 'jose';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {GUIDANCE, collection, type Json} from './harness.ts';
import {INSTRUCTIONS, guidanceCodes, toolsFor} from '../src/guidance.ts';
import {BOUNDS} from '../src/config.ts';

const c = await collection();
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'css-study-runtime-'));
execFileSync(
  'npx',
  [
    '--no-install',
    'wrangler',
    'deploy',
    fileURLToPath(new URL('runtime/entry.ts', import.meta.url)),
    '--dry-run',
    '--outdir',
    dir,
    '--config',
    fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)),
    '--name',
    'css-study-runtime',
  ],
  {
    cwd: root,
    stdio: 'pipe',
    env: {...process.env, WRANGLER_SEND_METRICS: 'false'},
  },
);
const script = readdirSync(dir).find(f => f.endsWith('.js'))!;

const pair = await generateKeyPair('RS256', {extractable: true});
const jwk = {...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256'};
const mf = new Miniflare(
  convertV4MiniflareOptions({
    // The bundle and the guidance text modules Wrangler wrote beside it.
    modules: readdirSync(dir)
      .filter(f => f === script || /^[0-9a-f]{40}-.+\.md$/.test(f))
      .sort((a, b) => Number(b === script) - Number(a === script))
      .map(f => ({
        type: f.endsWith('.js') ? ('ESModule' as const) : ('Text' as const),
        path: join(dir, f),
      })),
    modulesRoot: dir,
    compatibilityDate: '2026-11-05',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: ['TEXT_DB', 'SAIDS_DB'],
    r2Buckets: ['EVIDENCE'],
    bindings: {
      INSTANCE: 'test',
      ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
      ACCESS_AUD: 'study',
      CHECK_CLIENT_ID: 'check.access',
      TEST_JWK: JSON.stringify(jwk),
    },
  }),
);

/** Copy a prepared SQLite database into a local D1 database: schema, then rows. */
async function seed(source: DatabaseSync, target: D1Database) {
  const schema = source
    .prepare(
      "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type = 'index', rowid",
    )
    .all() as {type: string; name: string; sql: string}[];
  for (const {sql} of schema) await target.prepare(sql).run();
  for (const {name} of schema.filter(s => s.type === 'table')) {
    const rows = source.prepare(`SELECT * FROM "${name}"`).all();
    for (let i = 0; i < rows.length; i += 50)
      await target.batch(
        rows.slice(i, i + 50).map(row => {
          const columns = Object.keys(row);
          return target
            .prepare(
              `INSERT INTO "${name}" (${columns.map(n => `"${n}"`).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
            )
            .bind(...Object.values(row));
        }),
      );
  }
}
await seed(c.t.text.db, (await mf.getD1Database('TEXT_DB')) as never);
await seed(c.t.saids.db, (await mf.getD1Database('SAIDS_DB')) as never);
const bucket = await mf.getR2Bucket('EVIDENCE');
for (const [key, bytes] of c.t.evidence.objects) await bucket.put(key, bytes);

const sign = (claims: Record<string, string>) =>
  new SignJWT(claims)
    .setProtectedHeader({alg: 'RS256', kid: 'k'})
    .setIssuer('https://test.cloudflareaccess.com')
    .setAudience('study')
    .setExpirationTime('5m')
    .sign(pair.privateKey);
const owner = await sign({email: 'reader@example.invalid'});
const check = await sign({common_name: 'check.access'});

async function rpc(
  method: string,
  params: object,
  token = owner,
): Promise<Json> {
  const response = await mf.dispatchFetch('https://study.example.invalid/mcp', {
    method: 'POST',
    headers: {
      'Cf-Access-Jwt-Assertion': token,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
  });
  const text = await response.text();
  return JSON.parse(text.startsWith('{') ? text : text.split('data: ')[1]);
}

/** Follow a tool through `next` in the runtime. */
async function follow(name: string, args: object): Promise<Json[]> {
  const bodies: Json[] = [];
  const gated = {
    work: 'exegesis',
    code: (await guidanceCodes(GUIDANCE)).exegesis,
  };
  let next: object = {...args, ...gated};
  for (;;) {
    const {result} = await rpc('tools/call', {name, arguments: next});
    const body = JSON.parse(result.content[0].text);
    assert.ok(!result.isError, JSON.stringify(body));
    bodies.push(body);
    if (!body.next) return bodies;
    next = {cursor: body.next, ...gated};
  }
}

test('in the Workers runtime every tool returns what the Node path returns, through every next', async t => {
  t.after(async () => {
    await mf.dispose();
    rmSync(dir, {recursive: true, force: true});
  });
  const calls: [Parameters<typeof c.follow>[0], object][] = [
    ['sources', {}],
    [
      'passage',
      {
        refs: [
          'Gen.1.1',
          'Gen.31.55-32.1',
          'heb-mt:Gen.32',
          'Mark.12.14-15',
          'John.7.53',
        ],
        keys: true,
      },
    ],
    ['passage', {refs: ['Gen.4.8']}],
    ['entries', {keys: ['subj:big', 'strong:H0001', 'lemma:ἀρχή']}],
    ['links', {ref: 'Gen.1.1'}],
    ['links', {ref: 'eng-openbible:2Cor.13.14'}],
    ['occurrences', {key: 'lemma:λογος', sources: ['syn-text']}],
  ];
  for (const [name, args] of calls)
    assert.deepEqual(
      await follow(name, args),
      // `entries` runs at the bound that leaves room for the character rules.
      await c.follow(
        name,
        args,
        name === 'entries'
          ? {
              MAX_RESULT_BYTES:
                BOUNDS.MAX_RESULT_BYTES -
                Buffer.byteLength(GUIDANCE.godsCharacter),
            }
          : {},
      ),
      `${name} ${JSON.stringify(args)}`,
    );
  // The bundle sends the pointer as instructions and the guidance files' bytes through the tool.
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 't', version: '1'},
  });
  assert.equal(init.result.instructions, INSTRUCTIONS);
  const call = async (name: string, args: object) =>
    (await rpc('tools/call', {name, arguments: args})).result.content[0]
      .text as string;
  assert.ok((await call('guidance', {})).startsWith(GUIDANCE.core.trimEnd()));
  const ticket = /`(word-study:[0-9a-f]{12})`/.exec(
    await call('guide_word_study', {}),
  )![1];
  const text = await call('guide_reading', {tickets: [ticket]});
  assert.ok(text.includes(toolsFor(GUIDANCE, ['word-study']).trimEnd()));
  assert.ok(text.includes(GUIDANCE.reading.trimEnd()));
  assert.ok(
    text.endsWith(
      `- word-study: \`${(await guidanceCodes(GUIDANCE))['word-study']}\`\n`,
    ),
  );
  const refused = await rpc(
    'tools/call',
    {name: 'sources', arguments: {}},
    check,
  );
  assert.equal(refused.error.code, -32001);
});
