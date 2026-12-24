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
  SOURCE_RULES,
  SOURCE_USES,
  TOPICS,
  guidanceCodes,
  methodsFor,
  rulesPointer,
  toolsFor,
} from '../src/guidance.ts';
import {DESCRIPTIONS, type Name} from '../src/tools.ts';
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

async function rpc(
  method: string,
  params: object,
  via = worker,
): Promise<Json> {
  const response = await via.fetch(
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

/** The method files a kind of work receives, the method of study first. */
const shared = (topic: (typeof TOPICS)[number]) => [
  GUIDANCE.method,
  ...methodsFor([topic]).map(t => GUIDANCE[t]),
];

/** Each part occurs exactly once in the text. */
function includesOnce(text: string, parts: string[]) {
  for (const part of parts.map(p => p.trimEnd())) {
    assert.ok(text.includes(part));
    assert.equal(text.indexOf(part), text.lastIndexOf(part), 'once');
  }
}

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
    const tools = toolsFor(GUIDANCE, methodsFor([topic]));
    const code = await guidanceCode(topic, tools, shared(topic).join('\n'));
    assert.ok(text.startsWith(tools.trimEnd()), topic);
    assert.doesNotMatch(text, /^Kinds: /m, topic);
    assert.ok(!text.includes(GUIDANCE.study.trimEnd()), 'no core by default');
    const first = (await guidance({work: [topic], core: true})).content[0].text;
    assert.equal(first, `${GUIDANCE.study.trimEnd()}\n\n${text}`, topic);
    assert.ok(
      text.includes(
        shared(topic)
          .map(part => part.trimEnd())
          .join('\n\n'),
      ),
      topic,
    );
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
  includesOnce(two, [GUIDANCE.method, GUIDANCE.translation]);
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
    {core: true},
    {sources: []},
    {sources: ['tagnt']},
    {work: ['theme'], sources: ['rahlfs', 'rahlfs']},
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
  // A section of some kinds changes only their codes.
  const aids = await guidanceCodes({
    ...GUIDANCE,
    tools: GUIDANCE.tools.replace(
      'Kinds: translation, word-study, exegesis, theme\n',
      'Kinds: translation, word-study, exegesis, theme\nx\n',
    ),
  });
  const AIDS = [
    'translation',
    'word-study',
    'exegesis',
    'comparison',
    'theme',
    'doctrine',
  ];
  const shared = await guidanceCodes({
    ...GUIDANCE,
    method: GUIDANCE.method + ' ',
  });
  const method = await guidanceCodes({
    ...GUIDANCE,
    theme: GUIDANCE.theme + ' ',
  });
  for (const topic of TOPICS) {
    assert.match(base[topic], /^[0-9a-f]{12}$/);
    assert.equal(core[topic], base[topic], topic);
    assert.notEqual(tools[topic], base[topic], topic);
    assert.notEqual(shared[topic], base[topic], topic);
    assert.equal(aids[topic] === base[topic], !AIDS.includes(topic), topic);
    assert.equal(
      method[topic] === base[topic],
      !['theme', 'doctrine'].includes(topic),
      topic,
    );
  }
  assert.equal(new Set(Object.values(base)).size, TOPICS.length);
});

test('source rules come only when requested, alone or before the codes', async () => {
  const rules = GUIDANCE.sources.rahlfs.trimEnd();
  const plain = (await guidance({work: [...TOPICS], core: true})).content[0]
    .text;
  assert.doesNotMatch(plain, /rahlfs|kaige/i);
  const alone = (await guidance({sources: ['rahlfs']})).content[0].text;
  assert.equal(alone, `${rules}\n`);
  const theme = (await guidance({work: ['theme']})).content[0].text;
  const both = (await guidance({work: ['theme'], sources: ['rahlfs']}))
    .content[0].text;
  assert.equal(
    both,
    theme.replace('## Guidance codes', () => `${rules}\n\n## Guidance codes`),
  );
});

test('every result that involves a source with rules points to them; others do not', async () => {
  const pointer = {rahlfs: rulesPointer('rahlfs')};
  const rules = async (name: Name, args: object) => {
    const {body, error, text} = await c.call(name, args);
    assert.ok(!error, text);
    if (body.rules) assert.ok(text.startsWith('{"rules":'), 'first');
    return body.rules;
  };
  const refs = ['John.3.16'];
  const sources = ['rahlfs'];
  assert.deepEqual(
    await rules('occurrences', {key: 'lemma:ἀρχή', sources}),
    pointer,
  );
  assert.deepEqual(
    await rules('occurrences', {key: 'lemma:λόγος', sources}),
    pointer,
  );
  assert.deepEqual(await rules('passage', {refs, sources}), pointer);
  assert.equal(await rules('passage', {refs}), undefined);
  assert.equal(await rules('occurrences', {key: 'lemma:λόγος'}), undefined);
  assert.equal(await rules('sources', {}), undefined);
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
    occurrences: {key: 'lemma:λόγος'},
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

test('the host path: guidance gives a code, evidence runs with it, and a forced continuation carries it', async () => {
  const text = (await guidance({work: ['word-study'], core: true})).content[0]
    .text;
  const code = /- word-study: `([0-9a-f]{12})`\n$/.exec(text)?.[1];
  assert.ok(code, 'the code ends the guidance result');
  const gated = {work: 'word-study', code};
  const small = createWorker(GUIDANCE, {
    keys,
    deps: () => c.deps({MAX_RESULT_BYTES: 3000, MIN_SLICE_BYTES: 400}),
  });
  const call = async (args: object) =>
    (await rpc('tools/call', {name: 'entries', arguments: args}, small))
      .result as {content: {text: string}[]; isError?: boolean};
  const first = await call({keys: ['subj:big'], ...gated});
  assert.ok(!first.isError, first.content[0].text);
  const {next} = JSON.parse(first.content[0].text);
  assert.ok(next, 'the small bound forces a continuation');
  const resumed = await call({cursor: next, ...gated});
  assert.ok(!resumed.isError, resumed.content[0].text);
  const refused = await call({cursor: next});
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
  ['method.md', GUIDANCE.method],
  ['character-use.md', GUIDANCE.characterUse],
  ...TOPICS.map(t => [`methods/${t}.md`, GUIDANCE[t]] as [string, string]),
  ...SOURCE_RULES.map(
    id => [`sources/${id}.md`, GUIDANCE.sources[id]] as [string, string],
  ),
];

test('the guidance files are exactly the core, tools, character rules, topics and source rules, within their sizes and without URLs', () => {
  assert.deepEqual(
    readdirSync(dir, {recursive: true, encoding: 'utf8'})
      .filter(f => f.endsWith('.md'))
      .sort(),
    FILES.map(([f]) => f).sort(),
    'every file has a topic or source and every topic and source a file',
  );
  for (const [file, text] of FILES) {
    const limit =
      {
        'study.md': 8,
        'tools.md': 8,
        'method.md': 24,
        'methods/translation.md': 10,
        'character-use.md': 3,
      }[file] ?? (file.startsWith('sources/') ? 3 : 6);
    assert.ok(
      Buffer.byteLength(text) <= limit * 1024,
      `${file} exceeds ${limit} KiB`,
    );
    // Only the method names websites: those the AI may consult.
    if (file !== 'method.md')
      assert.doesNotMatch(text, /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i, file);
  }
});

/** Code spans that begin with a word and then a space and a JSON object: example calls. */
const CALL = /^([a-z][a-z-]*)(?: (\{.*\}))?$/s;
const TOOLS = new Set(['guidance', ...Object.keys(DESCRIPTIONS)]);

function spans(text: string) {
  return [...text.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
}

test('sources says what each source is for and which have rules; the tool guidance names none', async () => {
  const {body, error, text} = await c.call('sources', {});
  assert.ok(!error, text);
  for (const source of body.sources as Json[]) {
    assert.equal(source.use, SOURCE_USES[source.id], source.id);
    assert.equal(
      source.rules,
      (SOURCE_RULES as readonly string[]).includes(source.id) || undefined,
      source.id,
    );
  }
  for (const id of SOURCE_RULES) assert.ok(SOURCE_USES[id], `${id} has no use`);
  for (const id of Object.keys(SOURCE_USES))
    assert.ok(!GUIDANCE.tools.includes(`\`${id}\``), `tools.md names ${id}`);
});

test('every example call names an existing tool and runs as written on the test collection', async () => {
  const gated = {
    work: 'exegesis',
    code: (await guidanceCodes(GUIDANCE)).exegesis,
  };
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
        // A word lookup copied from an example must not return every aid.
        if (
          name === 'entries' &&
          (parsed.keys as string[]).some(k => /^(strong|lemma|morph-)/.test(k))
        )
          assert.ok(parsed.sources, `${file}: \`${span}\` names no sources`);
        // Run through the MCP path, gate included, as a host would call it.
        const result = await evidence(name, {...parsed, ...gated});
        assert.ok(
          !result.isError,
          `${file}: \`${span}\` ${result.content.at(-1)!.text}`,
        );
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

test('character rules come once, first, and a long entries sequence keeps one slice count within the bound', async () => {
  const bounds = {MAX_RESULT_BYTES: 3000, MIN_SLICE_BYTES: 400};
  const small = createWorker(GUIDANCE, {keys, deps: () => c.deps(bounds)});
  const codes = await guidanceCodes(GUIDANCE);
  const gated = {work: 'doctrine', code: codes.doctrine};
  let args: object = {keys: ['character:reference', 'subj:big'], ...gated};
  const responses: {content: {text: string}[]}[] = [];
  for (;;) {
    const {result} = await rpc(
      'tools/call',
      {name: 'entries', arguments: args},
      small,
    );
    assert.ok(!result.isError, JSON.stringify(result));
    responses.push(result);
    const total = result.content.reduce(
      (n: number, item: {text: string}) => n + Buffer.byteLength(item.text),
      0,
    );
    assert.ok(total <= bounds.MAX_RESULT_BYTES, `${total} bytes`);
    const {next} = JSON.parse(result.content.at(-1).text);
    if (!next) break;
    args = {cursor: next, ...gated};
  }
  assert.deepEqual(
    responses.map(r => r.content.length),
    [2, ...responses.slice(1).map(() => 1)],
    'rules only with the first response',
  );
  assert.equal(responses[0].content[0].text, GUIDANCE.characterUse);
  const slices = responses
    .flatMap(r => JSON.parse(r.content.at(-1)!.text).entries ?? [])
    .flatMap((e: Json) => e.a ?? [])
    .filter((a: Json) => a.slice);
  assert.ok(slices.length > 2, `${slices.length} slices`);
  const n = slices[0].slice[1];
  assert.deepEqual(
    slices.map((a: Json) => a.slice),
    slices.map((_: Json, i: number) => [i + 1, n]),
    'sequential i under one n',
  );
  const whole = (await c.follow('entries', {keys: ['subj:big']}))
    .flatMap(b => b.entries[0].a)
    .map((a: Json) => a.t)
    .join('');
  assert.equal(
    slices.map((a: Json) => a.t).join(''),
    whole,
    'the stored article',
  );
  const plain = await evidence('entries', {keys: ['strong:H0001'], ...gated});
  assert.equal(plain.content.length, 1);
});

test('each kind gets the tool sections it needs, and every section names valid kinds', () => {
  const word = toolsFor(GUIDANCE, ['word-study']);
  assert.match(word, /## Language aids/);
  assert.match(word, /## Native numbering/);
  assert.doesNotMatch(word, /## Related passages/);
  const all = toolsFor(GUIDANCE, [...TOPICS]);
  assert.equal(
    all,
    GUIDANCE.tools.replace(/^Kinds: .+\n/gm, ''),
    'every section reaches some kind',
  );
  assert.throws(() =>
    toolsFor({...GUIDANCE, tools: '# T\n\n## S\nKinds: prayer\n'}, ['theme']),
  );
  assert.throws(() =>
    toolsFor({...GUIDANCE, tools: '# T\n\n## S\nbody\n'}, ['theme']),
  );
});
