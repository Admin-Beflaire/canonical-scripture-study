/**
 * Study guidance (Study Guidance §4.1): delivery through `initialize` and the
 * `guidance` tool, the pointer in every evidence tool description, the file
 * rules, and the guidance's consistency with the tools: every example call in
 * the guidance names an existing tool and runs on the test collection.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {createLocalJWKSet, exportJWK, generateKeyPair, SignJWT} from 'jose';
import {GUIDANCE_DESCRIPTION, POINTER, TOPICS} from '../src/guidance.ts';
import {DESCRIPTIONS} from '../src/tools.ts';
import {createWorker, type Env} from '../src/worker.ts';
import {GUIDANCE, collection, type Json} from './harness.ts';

const c = await collection();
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
const token = await new SignJWT({email: 'reader@example.invalid'})
  .setProtectedHeader({alg: 'RS256', kid: 'k'})
  .setIssuer(`https://${env.ACCESS_TEAM_DOMAIN}`)
  .setAudience('study')
  .setExpirationTime('5m')
  .sign(pair.privateKey);
const worker = createWorker(GUIDANCE, {keys, deps: () => c.deps()});

async function rpc(method: string, params: object): Promise<Json> {
  const response = await worker.fetch(
    new Request('https://study.example.invalid/mcp', {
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
  return JSON.parse(body.startsWith('{') ? body : body.split('data: ')[1]);
}

const guidance = async (args: object) =>
  (await rpc('tools/call', {name: 'guidance', arguments: args})).result as {
    content: {text: string}[];
    isError?: boolean;
  };

test('initialize delivers the core guidance; guidance returns the core and each topic', async () => {
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 't', version: '1'},
  });
  assert.equal(init.result.instructions, GUIDANCE.study);
  assert.equal((await guidance({})).content[0].text, GUIDANCE.study);
  for (const topic of TOPICS) {
    const result = await guidance({topic});
    assert.equal(result.content.length, 1);
    assert.equal(result.content[0].text, GUIDANCE[topic], topic);
  }
  for (const args of [{topic: 'prayer'}, {topic: 'translation', depth: 1}]) {
    const refused = await guidance(args);
    assert.equal(refused.isError, true);
    assert.equal(
      JSON.parse(refused.content[0].text).error.code,
      'invalid_input',
    );
  }
  const lines = c.logs.filter(l => l.tool === 'guidance');
  assert.deepEqual(
    lines.slice(0, 2).map(l => [l.outcome, l.bytes]),
    [
      ['ok', Buffer.byteLength(GUIDANCE.study)],
      ['ok', Buffer.byteLength(GUIDANCE.translation)],
    ],
    'each guidance call logs one line, without its arguments',
  );
  assert.ok(lines.every(l => !('topic' in l)));
});

test('tools/list offers guidance first; every evidence tool description begins with the pointer', async () => {
  const {tools} = (await rpc('tools/list', {})).result as {
    tools: {name: string; description: string; inputSchema: Json}[];
  };
  assert.equal(tools[0].name, 'guidance');
  assert.equal(tools[0].description, GUIDANCE_DESCRIPTION);
  assert.deepEqual(tools[0].inputSchema.properties.topic.enum, [...TOPICS]);
  for (const tool of tools.slice(1)) {
    assert.ok(tool.name in DESCRIPTIONS, tool.name);
    assert.ok(tool.description.startsWith(POINTER), tool.name);
  }
});

const dir = new URL('../guidance/', import.meta.url);
const FILES: [string, string][] = [
  ['study.md', GUIDANCE.study],
  ...TOPICS.map(t => [`methods/${t}.md`, GUIDANCE[t]] as [string, string]),
];

test('the guidance files are exactly the core and the topics, within their sizes and without URLs', () => {
  assert.deepEqual(
    readdirSync(dir, {recursive: true, encoding: 'utf8'})
      .filter(f => f.endsWith('.md'))
      .sort(),
    FILES.map(([f]) => f).sort(),
    'every file has a topic and every topic a file',
  );
  for (const [file, text] of FILES) {
    const limit = file === 'study.md' ? 16 * 1024 : 6 * 1024;
    assert.ok(Buffer.byteLength(text) <= limit, `${file} exceeds ${limit}`);
    assert.doesNotMatch(text, /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i, file);
  }
});

/** Code spans that begin with a word and then a space and a JSON object: example calls. */
const CALL = /^([a-z][a-z-]*)(?: (\{.*\}))?$/s;
const TOOLS = new Set(['guidance', ...Object.keys(DESCRIPTIONS)]);

function spans(text: string) {
  return [...text.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
}

test('every example call names an existing tool and runs as written on the test collection', async () => {
  let examples = 0;
  for (const [file, text] of FILES)
    for (const span of spans(text)) {
      const [, name, args] = span.match(CALL) ?? [];
      if (!name || (!args && !TOOLS.has(name))) continue;
      assert.ok(TOOLS.has(name), `${file}: \`${span}\` names no tool`);
      if (!args) continue;
      examples++;
      const parsed = JSON.parse(args) as Record<string, unknown>;
      if (name === 'guidance') {
        const result = await guidance(parsed);
        assert.ok(!result.isError, `${file}: \`${span}\``);
      } else if ('cursor' in parsed) {
        // A cursor example is a placeholder: its shape is checked, it is not run.
        assert.deepEqual(Object.keys(parsed), ['cursor'], `${file}: ${span}`);
        assert.ok(
          typeof parsed.cursor === 'string' && parsed.cursor.length > 0,
          `${file}: \`${span}\` needs a nonempty string cursor`,
        );
      } else {
        const {body, error} = await c.call(
          name as Parameters<typeof c.call>[0],
          parsed,
        );
        assert.ok(!error, `${file}: \`${span}\` ${JSON.stringify(body)}`);
      }
    }
  assert.ok(examples >= 20, `${examples} example calls`);
});

test('the core guidance names every method topic', () => {
  for (const topic of TOPICS)
    assert.ok(
      GUIDANCE.study.includes(`guidance {"topic": "${topic}"}`),
      `study.md names ${topic}`,
    );
});
