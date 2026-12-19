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
import {guidanceCode} from '@css/platform/src/index.ts';
import {
  GUIDANCE_DESCRIPTION,
  INSTRUCTIONS,
  POINTER,
  TOPICS,
  guidanceCodes,
} from '../src/guidance.ts';
import {DESCRIPTIONS} from '../src/tools.ts';
import {BOUNDS} from '../src/config.ts';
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

test('initialize sends the pointer; guidance returns the core on request, the tool guidance, the methods and their codes last', async () => {
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 't', version: '1'},
  });
  assert.equal(init.result.instructions, INSTRUCTIONS);
  assert.ok(!init.result.instructions.includes(GUIDANCE.study.slice(0, 200)));
  for (const topic of TOPICS) {
    const result = await guidance({work: [topic]});
    assert.equal(result.content.length, 1);
    const text = result.content[0].text;
    const code = await guidanceCode(topic, GUIDANCE.tools, GUIDANCE[topic]);
    assert.ok(text.startsWith(GUIDANCE.tools.trimEnd()), topic);
    assert.ok(!text.includes(GUIDANCE.study.trimEnd()), 'no core by default');
    const first = (await guidance({work: [topic], core: true})).content[0].text;
    assert.equal(first, `${GUIDANCE.study.trimEnd()}\n\n${text}`, topic);
    assert.ok(text.includes(GUIDANCE[topic].trimEnd()), topic);
    assert.ok(text.endsWith(`- ${topic}: \`${code}\`\n`), topic);
    assert.equal(text.indexOf(code), text.lastIndexOf(code), 'code once');
    assert.ok(
      text.indexOf('## Guidance codes') >
        text.indexOf(GUIDANCE[topic].trimEnd()),
    );
  }
  const two = (await guidance({work: ['tensions', 'exegesis']})).content[0]
    .text;
  assert.ok(
    two.indexOf(GUIDANCE.exegesis.trimEnd()) <
      two.indexOf(GUIDANCE.tensions.trimEnd()),
    'methods in the order of the kinds of work',
  );
  assert.match(
    two,
    /- exegesis: `[0-9a-f]{12}`\n- tensions: `[0-9a-f]{12}`\n$/,
  );
  for (const args of [
    {},
    {work: []},
    {work: ['prayer']},
    {work: ['theme', 'theme']},
    {topic: 'translation'},
    {work: ['theme'], depth: 1},
    {work: ['theme'], core: 'yes'},
  ]) {
    const refused = await guidance(args);
    assert.equal(refused.isError, true);
    assert.equal(
      JSON.parse(refused.content[0].text).error.code,
      'invalid_input',
    );
  }
  const lines = c.logs.filter(l => l.tool === 'guidance');
  assert.ok(lines.length >= TOPICS.length);
  assert.ok(
    lines.every(
      l =>
        !('work' in l) &&
        [undefined, 'invalid_input'].includes(l.code as string),
    ),
    'each guidance call logs one line, without its arguments',
  );
});

test('a change to the tool guidance or a method changes exactly the affected codes; the core changes none', async () => {
  const base = await guidanceCodes(GUIDANCE);
  const core = await guidanceCodes({...GUIDANCE, study: GUIDANCE.study + ' '});
  const tools = await guidanceCodes({...GUIDANCE, tools: GUIDANCE.tools + ' '});
  const method = await guidanceCodes({
    ...GUIDANCE,
    theme: GUIDANCE.theme + ' ',
  });
  for (const topic of TOPICS) {
    assert.match(base[topic], /^[0-9a-f]{12}$/);
    assert.equal(core[topic], base[topic], topic);
    assert.notEqual(tools[topic], base[topic], topic);
    assert.equal(method[topic] === base[topic], topic !== 'theme', topic);
  }
  assert.equal(new Set(Object.values(base)).size, TOPICS.length);
});

const evidence = async (name: string, args: object) =>
  (await rpc('tools/call', {name, arguments: args})).result as {
    content: {text: string}[];
    isError?: boolean;
  };

test('every evidence call needs work and its current code, checked before any read', async () => {
  const codes = await guidanceCodes(GUIDANCE);
  const own = {
    sources: {},
    passage: {refs: ['John.3.16']},
    entries: {keys: ['character:reference']},
    links: {ref: 'John.3.16'},
    occurrences: {key: 'lemma:λόγος', counts: true},
  };
  for (const [name, args] of Object.entries(own)) {
    for (const wrong of [
      {},
      {code: codes.exegesis},
      {work: 'prayer', code: codes.exegesis},
      {work: 'exegesis'},
      {work: 'exegesis', code: codes.theme},
      {work: 'exegesis', code: codes.exegesis.toUpperCase()},
    ]) {
      const before = c.logs.length;
      const refused = await evidence(name, {...args, ...wrong});
      assert.equal(refused.isError, true, `${name} ${JSON.stringify(wrong)}`);
      const {error} = JSON.parse(refused.content[0].text);
      assert.equal(error.code, 'guidance');
      assert.match(error.message, /Call `guidance`/);
      for (const code of Object.values(codes))
        assert.ok(!error.message.includes(code), 'no code in the refusal');
      const logged = c.logs.slice(before);
      assert.deepEqual(
        logged.map(l => [l.tool, l.code, l.d1, l.r2]),
        [[name, 'guidance', undefined, undefined]],
        'one line, no read',
      );
    }
    const ok = await evidence(name, {
      ...args,
      work: 'exegesis',
      code: codes.exegesis,
    });
    assert.ok(!ok.isError, `${name}: ${ok.content[0].text}`);
  }
});

test('a continuation carries cursor, work and code', async () => {
  const codes = await guidanceCodes(GUIDANCE);
  const gated = {work: 'word-study', code: codes['word-study']};
  const first = await evidence('passage', {
    refs: ['Gen.1'],
    detail: 'full',
    ...gated,
  });
  assert.ok(!first.isError, first.content[0].text);
  const {next} = JSON.parse(first.content[0].text);
  if (!next) return;
  const resumed = await evidence('passage', {cursor: next, ...gated});
  assert.ok(!resumed.isError, resumed.content[0].text);
  const refused = await evidence('passage', {cursor: next});
  assert.equal(JSON.parse(refused.content[0].text).error.code, 'guidance');
});

test('tools/list offers guidance first; every evidence tool requires work and code and begins with the pointer', async () => {
  const {tools} = (await rpc('tools/list', {})).result as {
    tools: {name: string; description: string; inputSchema: Json}[];
  };
  assert.equal(tools[0].name, 'guidance');
  assert.equal(tools[0].description, GUIDANCE_DESCRIPTION);
  assert.deepEqual(tools[0].inputSchema.properties.work.items.enum, [
    ...TOPICS,
  ]);
  for (const tool of tools.slice(1)) {
    assert.ok(tool.name in DESCRIPTIONS, tool.name);
    assert.ok(tool.description.startsWith(POINTER), tool.name);
    for (const branch of tool.inputSchema.anyOf as Json[])
      assert.deepEqual(
        ['code', 'work'].filter(k => branch.required?.includes(k)),
        ['code', 'work'],
        tool.name,
      );
  }
});

const dir = new URL('../guidance/', import.meta.url);
const FILES: [string, string][] = [
  ['study.md', GUIDANCE.study],
  ['tools.md', GUIDANCE.tools],
  ['character-use.md', GUIDANCE.characterUse],
  ...TOPICS.map(t => [`methods/${t}.md`, GUIDANCE[t]] as [string, string]),
];

test('the guidance files are exactly the core, tools, character rules and topics, within their sizes and without URLs', () => {
  assert.deepEqual(
    readdirSync(dir, {recursive: true, encoding: 'utf8'})
      .filter(f => f.endsWith('.md'))
      .sort(),
    FILES.map(([f]) => f).sort(),
    'every file has a topic and every topic a file',
  );
  for (const [file, text] of FILES) {
    const limit =
      {'study.md': 8, 'tools.md': 8, 'character-use.md': 3}[file] ?? 6;
    assert.ok(
      Buffer.byteLength(text) <= limit * 1024,
      `${file} exceeds ${limit} KiB`,
    );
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

test('the core guidance names every kind of work', () => {
  for (const topic of TOPICS)
    assert.ok(
      GUIDANCE.study.includes(`- \`${topic}\`: `),
      `study.md names ${topic}`,
    );
});

test('entries for the character study returns the character rules first, within the bound', async () => {
  const codes = await guidanceCodes(GUIDANCE);
  const gated = {work: 'doctrine', code: codes.doctrine};
  for (const keys of [['character:reference'], ['character:study']]) {
    const result = await evidence('entries', {keys, ...gated});
    assert.ok(!result.isError, result.content.at(-1)!.text);
    assert.equal(result.content.length, 2, keys[0]);
    assert.equal(result.content[0].text, GUIDANCE.characterUse);
    assert.ok(
      Buffer.byteLength(result.content[0].text) +
        Buffer.byteLength(result.content[1].text) <=
        BOUNDS.MAX_RESULT_BYTES,
    );
    const {next} = JSON.parse(result.content[1].text);
    if (next) {
      const more = await evidence('entries', {cursor: next, ...gated});
      assert.equal(more.content.length, 1, 'no rules on continuation');
    }
  }
  const plain = await evidence('entries', {keys: ['strong:H0001'], ...gated});
  assert.equal(plain.content.length, 1);
});
