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
  SHARED,
  SOURCE_USES,
  TOPICS,
  guidanceCodes,
  guideName,
  guideTools,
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

const tool = async (name: string, args: object = {}) =>
  (await rpc('tools/call', {name, arguments: args})).result as {
    content: {text: string}[];
    isError?: boolean;
  };
const text = async (name: string, args: object = {}) =>
  (await tool(name, args)).content[0].text;
const ticketOf = async (topic: (typeof TOPICS)[number]) =>
  /`([a-z-]+:[0-9a-f]{12})`\n$/.exec(await text(guideName(topic)))![1];

test('initialize sends the pointer; guidance returns the core; each guide gives its method and a ticket', async () => {
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 't', version: '1'},
  });
  assert.equal(init.result.instructions, INSTRUCTIONS);
  assert.equal(await text('guidance'), GUIDANCE.core);
  for (const topic of TOPICS) {
    const method = await text(guideName(topic));
    assert.ok(method.startsWith(GUIDANCE[topic].trimEnd()), topic);
    assert.ok(GUIDANCE.core.includes(`\`${guideName(topic)}\``), topic);
    const reading = await text('guide_reading', {
      tickets: [await ticketOf(topic)],
    });
    const tools = toolsFor(GUIDANCE, methodsFor([topic]));
    const code = await guidanceCode(
      topic,
      tools,
      [GUIDANCE.reading, ...methodsFor([topic]).map(t => GUIDANCE[t])].join(
        '\n',
      ),
    );
    assert.ok(reading.includes(tools.trimEnd()), topic);
    assert.doesNotMatch(reading, /^Kinds: /m, topic);
    assert.ok(reading.includes(GUIDANCE.reading.trimEnd()), topic);
    assert.ok(reading.endsWith(`- ${topic}: \`${code}\`\n`), topic);
  }
  const two = await text('guide_reading', {
    tickets: [await ticketOf('tensions'), await ticketOf('exegesis')],
  });
  assert.match(
    two,
    /- exegesis: `[0-9a-f]{12}`\n- tensions: `[0-9a-f]{12}`\n$/,
  );
});

test('the shared guides and the layouts come on request; wrong arguments and tickets are refused', async () => {
  for (const [name, {file}] of Object.entries(SHARED))
    assert.equal(await text(name), GUIDANCE[file]);
  const layout = await text('guide_presentation', {work: ['exegesis']});
  assert.ok(layout.startsWith(GUIDANCE.presentation.trimEnd()));
  assert.ok(
    layout.indexOf(GUIDANCE.layouts.translation.trimEnd()) <
      layout.indexOf(GUIDANCE.layouts.exegesis.trimEnd()),
    'exegesis brings the translation layout',
  );
  for (const [name, args] of [
    ['guidance', {sources: ['tahot']}],
    ['guidance', {work: ['theme']}],
    ['guide_theme', {core: true}],
    ['guide_reading', {}],
    ['guide_reading', {tickets: ['theme:000000000000']}],
    ['guide_presentation', {}],
  ] as const) {
    const result = await tool(name, args);
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.equal(
      JSON.parse(result.content[0].text).error.code,
      'invalid_input',
    );
  }
});

test('a change to the reading, tool or method guidance changes exactly the affected codes', async () => {
  const base = await guidanceCodes(GUIDANCE);
  const changed = async (part: Partial<typeof GUIDANCE>) => {
    const next = await guidanceCodes({...GUIDANCE, ...part});
    return TOPICS.filter(t => next[t] !== base[t]);
  };
  assert.deepEqual(await changed({core: GUIDANCE.core + ' '}), []);
  assert.deepEqual(
    await changed({presentation: GUIDANCE.presentation + ' '}),
    [],
  );
  assert.deepEqual(await changed({reading: GUIDANCE.reading + ' '}), [
    ...TOPICS,
  ]);
  assert.deepEqual(await changed({tools: GUIDANCE.tools + ' '}), [...TOPICS]);
  assert.deepEqual(await changed({theme: GUIDANCE.theme + ' '}), [
    'theme',
    'doctrine',
  ]);
  for (const topic of TOPICS) assert.match(base[topic], /^[0-9a-f]{12}$/);
  assert.equal(new Set(Object.values(base)).size, TOPICS.length);
});

test('source rules come only when requested', async () => {
  for (const topic of TOPICS)
    assert.doesNotMatch(await text(guideName(topic)), /rahlfs/i, topic);
  assert.doesNotMatch(await text('guidance'), /rahlfs|kaige/i);
  assert.equal(
    await text('guidance', {sources: ['rahlfs']}),
    `${GUIDANCE.sources.rahlfs.trimEnd()}\n`,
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
      assert.match(error.message, /Call .*`guide_reading`/);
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
  const reading = await text('guide_reading', {
    tickets: [await ticketOf('word-study')],
  });
  const code = /- word-study: `([0-9a-f]{12})`\n$/.exec(reading)?.[1];
  assert.ok(code, 'the code ends the reading guidance');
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
  const guides = guideTools(GUIDANCE).map(t => t.name);
  assert.deepEqual(
    tools.slice(0, guides.length).map(t => t.name),
    guides,
  );
  for (const tool of tools.slice(guides.length)) {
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
  ['core.md', GUIDANCE.core],
  ['reading.md', GUIDANCE.reading],
  ['tools.md', GUIDANCE.tools],
  ['presentation.md', GUIDANCE.presentation],
  ['gods-character.md', GUIDANCE.godsCharacter],
  ['variants.md', GUIDANCE.variants],
  ['interpretations.md', GUIDANCE.interpretations],
  ['context.md', GUIDANCE.context],
  ['words.md', GUIDANCE.words],
  ['websites.md', GUIDANCE.websites],
  ['check.md', GUIDANCE.check],
  ...TOPICS.map(t => [`methods/${t}.md`, GUIDANCE[t]] as [string, string]),
  ...TOPICS.map(
    t => [`layouts/${t}.md`, GUIDANCE.layouts[t]] as [string, string],
  ),
  ...SOURCE_RULES.map(
    id => [`sources/${id}.md`, GUIDANCE.sources[id]] as [string, string],
  ),
];

test('the guidance files are exactly the parts, methods, layouts and source rules, short and without URLs', () => {
  assert.deepEqual(
    readdirSync(dir, {recursive: true, encoding: 'utf8'})
      .filter(f => f.endsWith('.md'))
      .sort(),
    FILES.map(([f]) => f).sort(),
    'every file has a tool and every tool a file',
  );
  for (const [file, text] of FILES) {
    const limit =
      {'tools.md': 8, 'reading.md': 8, 'methods/translation.md': 7}[file] ??
      (file.startsWith('sources/') || file.startsWith('methods/') ? 5 : 6);
    assert.ok(
      Buffer.byteLength(text) <= limit * 1024,
      `${file} exceeds ${limit} KiB`,
    );
    // Only the website guidance names websites: those the AI may consult.
    if (file !== 'websites.md')
      assert.doesNotMatch(text, /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i, file);
  }
});

/** Code spans that begin with a word and then a space and a JSON object: example calls. */
const CALL = /^([a-z][a-z_-]*)(?: (\{.*\}))?$/s;
const TOOLS = new Set([
  ...guideTools(GUIDANCE).map(t => t.name),
  ...Object.keys(DESCRIPTIONS),
]);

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
      if (name === 'guidance' || name.startsWith('guide_')) {
        const result = await tool(name, parsed);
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
  assert.equal(responses[0].content[0].text, GUIDANCE.godsCharacter);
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
