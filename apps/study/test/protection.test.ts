/** Read-only protections, Access, provider failures, logging and availability. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createLocalJWKSet, exportJWK, generateKeyPair, SignJWT} from 'jose';
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {STATEMENTS} from '../src/db.ts';
import {guidanceCodes, guideTools} from '../src/guidance.ts';
import {createWorker, type Env} from '../src/worker.ts';
import {GUIDANCE, collection} from './harness.ts';

const gated = {code: (await guidanceCodes(GUIDANCE)).evidence};

const c = await collection();
const src = new URL('../src/', import.meta.url);
const files = readdirSync(src, {recursive: true, encoding: 'utf8'}).filter(f =>
  f.endsWith('.ts'),
);

test('Study reaches D1 only through the fixed statements and R2 only through get', () => {
  assert.deepEqual(STATEMENTS, LOOKUPS, 'the statements are the D1 contract');
  for (const file of files) {
    const text = readFileSync(new URL(file, src), 'utf8');
    if (file !== 'db.ts') {
      assert.doesNotMatch(text, /\.(prepare|exec|withSession)\s*\(/, file);
      assert.doesNotMatch(
        text,
        /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|PRAGMA)\s+\S/,
        file,
      );
    }
    assert.doesNotMatch(
      text,
      /\b(evidence|EVIDENCE)\s*\.\s*(put|delete|list|head|createMultipartUpload|resumeMultipartUpload)\b/,
      file,
    );
    assert.doesNotMatch(
      text,
      /(?<![.\w]|async )fetch\s*\(/,
      `${file}: no outbound request`,
    );
  }
});

const pair = await generateKeyPair('RS256', {extractable: true});
const keys = createLocalJWKSet({
  keys: [{...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256'}],
});
const env = {
  INSTANCE: 'test',
  ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
  ACCESS_AUD: 'study',
  CHECK_CLIENT_ID: 'check.access',
} as Env;
const sign = (claims: Record<string, string>) =>
  new SignJWT(claims)
    .setProtectedHeader({alg: 'RS256', kid: 'k'})
    .setIssuer(`https://${env.ACCESS_TEAM_DOMAIN}`)
    .setAudience('study')
    .setExpirationTime('5m')
    .sign(pair.privateKey);

const TOOL_NAMES = [
  ...guideTools(GUIDANCE).map(t => t.name),
  'study',
  'guide_gods_character',
  'sources',
  'passage',
  'entries',
  'links',
  'occurrences',
];

test('the Worker serves /mcp after the assertion check; the check identity cannot call tools', async () => {
  const worker = createWorker(GUIDANCE, {keys, deps: () => c.deps()});
  const rpc = async (
    method: string,
    params: object,
    token: string,
    path = '/mcp',
  ) => {
    const response = await worker.fetch(
      new Request(`https://study.example.invalid${path}`, {
        method: 'POST',
        headers: {
          'Cf-Access-Jwt-Assertion': token,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
      }),
      env,
    );
    const body = await response.text();
    return {
      status: response.status,
      message: body.startsWith('{')
        ? JSON.parse(body)
        : JSON.parse(body.split('data: ')[1] ?? 'null'),
    };
  };
  const owner = await sign({email: 'reader@example.invalid'});
  const check = await sign({common_name: 'check.access'});
  const init = await rpc(
    'initialize',
    {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: {name: 't', version: '1'},
    },
    check,
  );
  assert.equal(init.message.result.serverInfo.name, 'css-study');
  assert.deepEqual(Object.keys(init.message.result.capabilities), ['tools']);
  const list = await rpc('tools/list', {}, check);
  const tools = list.message.result.tools as {
    name: string;
    annotations: object;
  }[];
  assert.deepEqual(
    tools.map(t => t.name),
    TOOL_NAMES,
  );
  for (const tool of tools)
    assert.deepEqual(tool.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  assert.equal(
    (await rpc('tools/call', {name: 'sources', arguments: {}}, check)).message
      .error.code,
    -32001,
  );
  const called = await rpc(
    'tools/call',
    {name: 'passage', arguments: {refs: ['John.1.1'], ...gated}},
    owner,
  );
  assert.equal(
    JSON.parse(called.message.result.content[0].text).passages[0].texts[0].src,
    'tagnt',
  );
  assert.equal(called.message.result.structuredContent, undefined);
  assert.equal((await rpc('tools/list', {}, 'not-a-jwt')).status, 403);
  assert.equal((await rpc('tools/list', {}, owner, '/other')).status, 404);
});

test('a check-identity body is bounded before its method is read, also without a declared length', async () => {
  const worker = createWorker(GUIDANCE, {keys, deps: () => c.deps()});
  const check = await sign({common_name: 'check.access'});
  const padded = JSON.stringify({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {_meta: {pad: 'x'.repeat(70_000)}},
  });
  const streamed = await worker.fetch(
    new Request('https://study.example.invalid/mcp', {
      method: 'POST',
      headers: {'Cf-Access-Jwt-Assertion': check},
      body: new Blob([padded]).stream(),
      duplex: 'half',
    } as RequestInit),
    env,
  );
  const refusal = (await streamed.json()) as {error: {code: number}};
  assert.equal(refusal.error.code, -32001);
});

test('a provider error is retried once, then reported with safe diagnostics; a plan limit is not retried', async () => {
  const args = {refs: ['John.1.1', 'Mark.12.14']};
  const error = new Error('D1_ERROR: network connection lost');
  c.faults.d1.push(error);
  assert.ok(!(await c.call('passage', args)).error, 'one failure is retried');
  c.faults.d1.push(error, error);
  c.logs.length = 0;
  const failed = await c.call('passage', args);
  assert.deepEqual(failed.body.error.code, 'provider');
  assert.deepEqual(
    {...c.logs[0], ms: 0},
    {
      component: 'study',
      tool: 'passage',
      outcome: 'error',
      code: 'provider',
      stage: 'd1 text',
      reason: 'D1_ERROR',
      ms: 0,
      d1: 0,
      rows_read: 0,
      r2: 0,
      r2_bytes: 0,
    },
  );
  assert.ok(
    !JSON.stringify(c.logs).includes('John'),
    'arguments are never logged',
  );
  c.faults.d1.push(
    new Error('D1_ERROR: Exceeded daily rows read limit'),
    error,
  );
  assert.equal((await c.call('passage', args)).body.error.code, 'limit');
  assert.equal(c.faults.d1.length, 1, 'a plan limit is not retried');
  c.faults.d1.length = 0;
  c.faults.r2.push(new TypeError('network'), new TypeError('network'));
  const r2 = await c.call('entries', {keys: ['strong:G0746']});
  assert.deepEqual(
    [r2.body.error.code, c.logs.at(-1)!.stage, c.logs.at(-1)!.reason],
    ['provider', 'r2 read', 'TypeError'],
  );
  // A body that fails after its first bytes is read again whole once, then reported.
  c.faults.body.push(new TypeError('network'));
  const once = await c.call('entries', {keys: ['strong:G0746']});
  assert.ok(!once.error, JSON.stringify(once.body));
  assert.equal(c.logs.at(-1)!.r2, 2);
  c.faults.body.push(new TypeError('network'), new TypeError('network'));
  const twice = await c.call('entries', {keys: ['strong:G0746']});
  assert.deepEqual(
    [twice.body.error.code, c.logs.at(-1)!.stage, c.logs.at(-1)!.reason],
    ['provider', 'r2 read', 'TypeError'],
  );
  c.logs.length = 0;
  await c.call('links', {ref: 'Gen.1.1'});
  const [ok] = c.logs;
  assert.deepEqual(Object.keys(ok), [
    'component',
    'tool',
    'outcome',
    'ms',
    'd1',
    'rows_read',
    'r2',
    'r2_bytes',
    'bytes',
    'next',
  ]);
});

test('a withdrawn source is absent from every tool', async () => {
  const fresh = await collection();
  fresh.t.text.db.exec("DELETE FROM source WHERE id = 'tahot'");
  fresh.t.saids.db.exec("DELETE FROM source WHERE id = 'tbesh'");
  const bodies = [
    (await fresh.call('sources', {})).body,
    (await fresh.call('passage', {refs: ['Gen.1.1', 'Gen.31.55']})).body,
    (await fresh.call('entries', {keys: ['strong:H0001']})).body,
    (await fresh.call('occurrences', {key: 'lemma:אֱלֹהִים'})).body,
  ];
  for (const body of bodies)
    assert.ok(
      !/"(tahot|tbesh)"/.test(JSON.stringify(body)),
      JSON.stringify(body),
    );
  assert.deepEqual(bodies[1].missing, [
    ['Gen.1.1', 'none'],
    ['Gen.31.55', 'none'],
  ]);
  // An empty collection succeeds with nothing.
  for (const db of [fresh.t.text.db, fresh.t.saids.db])
    db.exec('DELETE FROM source');
  assert.deepEqual((await fresh.call('sources', {})).body, {sources: []});
  assert.deepEqual(
    (await fresh.call('links', {ref: 'John.1.1'})).body.missing,
    [['John.1.1', 'none']],
  );
});
