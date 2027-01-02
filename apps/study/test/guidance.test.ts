/**
 * Study guidance (Study Guidance §4.1): delivery through `initialize` and the
 * `guidance` tool, the pointer in every evidence tool description, the file
 * rules, and the guidance's consistency with the tools: every example call in
 * the guidance names an existing tool and runs on the test collection.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createLocalJWKSet, exportJWK, generateKeyPair, SignJWT} from 'jose';
import {guidanceCode} from '@css/platform/src/index.ts';
import {MODULES} from '../../../preparation/src/modules.ts';
import {
  ALL_STEPS,
  CHARACTER,
  GUIDANCE_DESCRIPTION,
  INSTRUCTIONS,
  KINDS,
  LAYOUTS,
  LESSONS,
  ROUNDS,
  markOfRound,
  LEADS,
  OWN_STEPS,
  POINTER,
  SOURCE_RULES,
  SOURCE_USES,
  STEPS,
  guidanceCodes,
  guideTools,
  markOf,
  questions,
  questionsIn,
  rulesPointer,
  stepBeside,
  type Step,
  type Studied,
} from '../src/guidance.ts';
import {
  FULL_CREDITS,
  SOURCE_CREDITS,
  creditOf,
  creditsEnd,
} from '../src/credits.ts';
import {DESCRIPTIONS, type Name} from '../src/tools.ts';
import {createWorker, type Env} from '../src/worker.ts';
import pkg from '../package.json' with {type: 'json'};
import {GUIDANCE, beforeFor, collection, type Json} from './harness.ts';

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
const codes = await guidanceCodes(GUIDANCE);
const steps = ALL_STEPS;

test('initialize sends the pointer; guidance returns the core, the tool guidance and the code', async () => {
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: {name: 't', version: '1'},
  });
  assert.equal(init.result.instructions, INSTRUCTIONS);
  const guidance = await text('guidance');
  assert.ok(
    guidance.startsWith(
      `You use Study ${pkg.version}.\n\n${GUIDANCE.core.trimEnd()}\n\n${GUIDANCE.tools.trimEnd()}\n\n`,
    ),
  );
  assert.ok(guidance.includes(`\`${codes.evidence}\``));
  assert.ok(
    !guidance.includes(codes.explaining),
    'the second code comes later',
  );
  assert.equal(
    codes.evidence,
    await guidanceCode(
      GUIDANCE.core,
      GUIDANCE.tools,
      ...steps.map(step => GUIDANCE.steps[step]),
      ...OWN_STEPS.map(name => GUIDANCE.own[name]),
    ),
  );
  assert.equal(
    codes.explaining,
    await guidanceCode(codes.evidence, GUIDANCE.godsCharacter),
  );
  for (const name of [
    'study',
    CHARACTER,
    'guide_plan',
    'guide_wisdom',
    'guide_conclusion',
    'guide_views',
    'guide_presentation',
  ])
    assert.ok(GUIDANCE.core.includes(`\`${name}\``), name);
});

test('each guide tool returns its files; wrong arguments are refused', async () => {
  const joined = (...parts: string[]) =>
    `${parts.map(p => p.trimEnd()).join('\n\n')}\n`;
  const {search, points, studyFile, views, variants, websites} = GUIDANCE;
  assert.equal(await text('guide_plan'), joined(search));
  assert.equal(await text('guide_study_file'), joined(studyFile));
  assert.equal(await text('guide_views'), joined(views, points));
  assert.equal(await text('guide_variants'), joined(variants));
  assert.equal(await text('guide_websites'), joined(websites));
  const {presentation, layouts, lessons, lessonCheck, translationCheck} =
    GUIDANCE;
  const end = creditsEnd(pkg.version);
  for (const kind of LAYOUTS)
    assert.equal(
      await text('guide_presentation', {kind}),
      joined(
        presentation,
        ...(kind === 'comparison' ? [layouts.translation] : []),
        layouts[kind],
        ...(kind === 'explanation'
          ? [...LESSONS.map(step => lessons[step]), lessonCheck]
          : []),
        ...(['translation', 'comparison'].includes(kind)
          ? [translationCheck]
          : []),
        end,
      ),
      kind,
    );
  for (const lesson of LESSONS) {
    assert.equal(
      await text('guide_presentation', {kind: 'explanation', lesson}),
      joined(layouts.explanation, lessons[lesson], lessonCheck, end),
      'a lesson has its own layout alone, and the check last',
    );
    const step = questions(GUIDANCE, 'explanation', lesson);
    assert.ok(step.length, `${lesson} is a step`);
  }
  for (const [name, args] of [
    ['guidance', {sources: ['tbesh']}],
    ['guidance', {kind: 'word'}],
    ['guide_plan', {core: true}],
    ['guide_presentation', {}],
    ['guide_presentation', {kind: 'theme'}],
    ['guide_presentation', {kind: 'word', lesson: 'world'}],
    ['guide_presentation', {kind: 'explanation', lesson: 'whole'}],
  ] as const) {
    const result = await tool(name, args);
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.equal(
      JSON.parse(result.content[0].text).error.code,
      'invalid_input',
    );
  }
});

test('guide_plan gives the plan only when every thing was searched by itself', async () => {
  const {thing: search, plan} = GUIDANCE;
  const answers = questionsIn(search).map(() => 'a finding');
  const how = `${search.trimEnd()}\n`;
  assert.equal(await text('guide_plan', {thing: 'rest'}), how);
  for (const [given, some] of [
    [6, answers.slice(1)],
    [0, answers.map(() => ' ')],
  ] as const) {
    const again = await text('guide_plan', {thing: 'rest', answers: some});
    assert.match(again, new RegExp(`^7 answers .* ${given} were given`));
    assert.ok(again.endsWith(`\n\n${how}`));
  }
  const long = await tool('guide_plan', {
    thing: 'rest',
    answers: answers.map(() => 'x'.repeat(8_001)),
  });
  assert.match(long.content[0].text, /answers\.0: .*8000/);
  const searched = async (thing: string) => {
    const result = await text('guide_plan', {thing, answers});
    assert.ok(!result.includes('a finding'), 'answers go nowhere');
    return JSON.parse(/keep (\{.*?\}) for/.exec(result)![1]) as Json;
  };
  const rest = await searched('rest');
  const sign = await searched('a sign');
  assert.equal(rest.thing, 'rest');
  const missing = await text('guide_plan', {
    things: [rest, {thing: 'holiness'}, {...sign, mark: rest.mark}],
  });
  assert.match(missing, /: holiness; a sign\. A plan needs/);
  assert.ok(!missing.includes(sign.mark), 'no mark in the message');
  assert.equal(
    await text('guide_plan', {things: [{...rest, thing: ' Rest'}, sign]}),
    `${plan.trimEnd()}\n`,
  );
  for (const args of [{answers}, {thing: 'rest', things: [rest]}])
    assert.equal((await tool('guide_plan', args)).isError, true);
});

test('guide_conclusion asks first, then says which passages were studied', async () => {
  const {check, conclusion, points} = GUIDANCE;
  const answers = questionsIn(check).map(() => 'a finding');
  const studied = ['Gen.1.1', 'John.1.1'];
  const mark = await markOf({kind: 'guided', refs: studied}, 'conclude');
  const question = 'What is rest?';
  const wisdom = {question, mark: await markOfRound(question, 'done')};
  const passages = [
    {refs: studied, mark},
    {refs: ['Mark.12.14-15'], mark},
    {refs: ['Ps.23']},
  ];
  for (const [args, line] of [
    [{}, ''],
    [{passages}, ''],
    [{answers}, '`passages` is needed too.\n\n'],
    [
      {passages, wisdom, answers: answers.slice(1)},
      '5 answers are needed, one for each question and none empty; 4 were given.\n\n',
    ],
  ] as const)
    assert.equal(
      await text('guide_conclusion', args),
      `${line}${check.trimEnd()}\n`,
      JSON.stringify(args),
    );
  const ending = `${conclusion.trimEnd()}\n\n${points.trimEnd()}\n`;
  for (const other of [
    undefined,
    {question: 'What is work?', mark: wisdom.mark},
    {question, mark: await markOfRound(question, 'test')},
  ]) {
    const without = await text('guide_conclusion', {
      passages,
      answers,
      ...(other && {wisdom: other}),
    });
    assert.match(without, /^The wisdom round is not done .*`guide_wisdom`/);
    assert.ok(!without.includes(wisdom.mark), 'no mark in the message');
  }
  const some = await text('guide_conclusion', {passages, wisdom, answers});
  assert.ok(some.endsWith(ending));
  assert.match(some, /Studied: Gen\.1\.1, John\.1\.1\.\n/);
  assert.match(some, /still open: Mark\.12\.14-15; Ps\.23\..*provisional/);
  assert.ok(!some.includes('a finding'), 'answers go nowhere');
  const all = await text('guide_conclusion', {
    passages: passages.slice(0, 1),
    wisdom,
    answers,
  });
  assert.match(all, /Every passage you named was studied/);
  assert.ok(all.endsWith(ending));
  const wrong = await tool('guide_conclusion', {passages: ['Ps.23'], answers});
  assert.equal(JSON.parse(wrong.content[0].text).error.code, 'invalid_input');
});

test('guide_wisdom opens each round only with an answer to every question of the one before', async () => {
  const question = 'What is rest?';
  let args: Json = {question};
  for (const round of ROUNDS) {
    const file = GUIDANCE.wisdom[round];
    const answers = questionsIn(file).map(() => 'a finding');
    const given = await text('guide_wisdom', args);
    assert.ok(given.startsWith(file.trimEnd()), round);
    const mark = await markOfRound(question, round);
    assert.ok(given.includes(`"${mark}" and those ${answers.length} answers`));
    for (const some of [undefined, answers.slice(1), answers.map(() => ' ')]) {
      const again = await text('guide_wisdom', {question, mark, answers: some});
      assert.match(again, new RegExp(`^${answers.length} answers are needed`));
      assert.ok(again.includes(file.trimEnd()), 'the same round again');
    }
    args = {question: ` ${question} `, mark, answers};
  }
  const done = await text('guide_wisdom', args);
  const mark = await markOfRound(question, 'done');
  assert.ok(done.includes(JSON.stringify({question, mark})));
  assert.ok(!done.includes('a finding'), 'answers go nowhere');
  for (const wrong of [
    {...args, mark: 'x'},
    {...args, question: 'Other?'},
  ])
    assert.match(await text('guide_wisdom', wrong), /^This is not the mark/);
  assert.equal((await tool('guide_wisdom', {})).isError, true);
});

test('a change to the guidance changes exactly the affected codes', async () => {
  const changed = async (part: Partial<typeof GUIDANCE>) => {
    const next = await guidanceCodes({...GUIDANCE, ...part});
    return [
      next.evidence !== codes.evidence,
      next.explaining !== codes.explaining,
    ];
  };
  const {core, tools, godsCharacter, presentation, points, own} = GUIDANCE;
  assert.deepEqual(await changed({core: `${core} `}), [true, true]);
  assert.deepEqual(await changed({tools: `${tools} `}), [true, true]);
  assert.deepEqual(await changed({steps: {...GUIDANCE.steps, whole: 'x'}}), [
    true,
    true,
  ]);
  assert.deepEqual(await changed({own: {...own, 'word/text': 'x'}}), [
    true,
    true,
  ]);
  assert.deepEqual(await changed({godsCharacter: `${godsCharacter} `}), [
    false,
    true,
  ]);
  assert.deepEqual(
    await changed({presentation: `${presentation} `, points: `${points} `}),
    [false, false],
  );
  for (const code of Object.values(codes)) assert.match(code, /^[0-9a-f]{12}$/);
});

/** What the last line of a step must say. */
async function expectedNext(study: Studied, step: Step) {
  const {kind, refs} = study;
  const mark = await markOf(study, step);
  const next = stepBeside(kind, step, 1);
  const count = questions(GUIDANCE, kind, step).length;
  if (kind === 'explanation')
    return [
      `\`lesson\` "${step}"`,
      `lesson "${{world: 'Their world', reading: 'The text itself', conclude: 'What it says to us'}[step as string]}" as a reply of its own`,
      'wait for the reader',
      next
        ? `\`step\` "${next}", the same \`refs\`, \`mark\` "${mark}" and your answers to the ${count} questions`
        : '"explanation" alone, and give everything the reader does not have yet',
    ];
  if (!next)
    return [
      `\`guide_presentation\` with \`kind\` "${kind}"`,
      ...(kind === 'guided' ? [JSON.stringify({refs, mark})] : []),
      // The explanation goes on from the finished translation.
      ...(kind === 'translation'
        ? [
            '`step` "world"',
            '"guided" and "whole"',
            `\`mark\` "${mark}"`,
            '`guide_gods_character`',
          ]
        : []),
    ];
  return [
    `\`kind\` "${kind}", \`step\` "${next}", \`mark\` "${mark}" and those ${count} answers`,
    ...(kind === 'word' && step === 'text' ? ['answered now'] : []),
    ...(kind !== 'word' && next === 'meaning' ? ['`words`'] : []),
  ];
}

test('every kind and step has its text and questions, and a last line for what comes next', async () => {
  for (const kind of KINDS)
    for (const step of STEPS[kind] as readonly Step[]) {
      const name = `${kind}/${step}`;
      const own = (GUIDANCE.own as Record<string, string>)[name];
      const file = own ?? GUIDANCE.steps[step];
      assert.equal(file.split('## Questions\n').length, 2, name);
      const asked = questions(GUIDANCE, kind, step);
      assert.deepEqual(
        asked.map(q => parseInt(q, 10)),
        asked.map((_, i) => i + 1),
        name,
      );
      assert.ok(asked.length >= 3, name);
      const study = {
        kind,
        refs: ['Gen.1.1'],
        ...(kind === 'word' && {words: ['strong:H1254A']}),
      };
      const {body, error, preface} = await c.call('study', {
        step,
        ...study,
        ...(await beforeFor(study, step)),
      });
      assert.ok(!error, `${name} ${JSON.stringify(body)}`);
      assert.equal(preface, `${file.trimEnd()}\n`, name);
      // Evidence that needs more responses comes first.
      const last = body.next
        ? (await c.follow('study', {cursor: body.next})).at(-1)!
        : body;
      for (const part of await expectedNext(study, step))
        assert.ok(last.then.includes(part), `${name}: ${last.then}`);
      assert.equal(Object.keys(last).at(-1), 'then', name);
      if (kind === 'explanation')
        assert.equal(
          last.then.includes('that ends with its closing'),
          step !== 'conclude',
          'the last lesson has no closing',
        );
    }
});

test('results outside their context end with the reminder to read it', async () => {
  const then = async (name: Name, args: object) => {
    const {body, error} = await c.call(name, args);
    assert.ok(!error, JSON.stringify(body));
    return body.then;
  };
  const refs = ['John.1.1'];
  assert.equal(await then('passage', {refs, context: 'none'}), LEADS);
  assert.equal(await then('passage', {refs}), undefined);
  assert.equal(await then('occurrences', {key: 'lemma:λόγος'}), LEADS);
  assert.equal(await then('links', {ref: 'John.1.1'}), LEADS);
  assert.equal(
    await then('links', {ref: 'John.1.1', kinds: ['aid']}),
    undefined,
  );
  assert.equal(await then('entries', {keys: ['strong:G0746']}), undefined);
});

test('source rules come only when requested', async () => {
  assert.doesNotMatch(await text('guidance'), /rahlfs|kaige/i);
  assert.equal(
    await text('guidance', {sources: ['rahlfs']}),
    `${GUIDANCE.sources.rahlfs.trimEnd()}\n`,
  );
  // The rules for dictionaries come once, before those of the dictionaries asked for.
  assert.equal(
    await text('guidance', {sources: ['ubs-hebrew', 'bdb']}),
    `${[GUIDANCE.dictionaries, GUIDANCE.sources.bdb, GUIDANCE.sources['ubs-hebrew']].map(t => t.trimEnd()).join('\n\n')}\n`,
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
  const text = {tagnt: rulesPointer('tagnt')};
  assert.deepEqual(await rules('passage', {refs: ['John.1.1']}), text);
  assert.deepEqual(await rules('occurrences', {key: 'lemma:λόγος'}), text);
  assert.equal(
    await rules('links', {ref: 'John.3.20', sources: ['syn-rel']}),
    undefined,
  );
  assert.equal(await rules('sources', {}), undefined);
});

const evidence = async (name: string, args: object) =>
  (await rpc('tools/call', {name, arguments: args})).result as {
    content: {text: string}[];
    isError?: boolean;
  };

test('every evidence call needs a current code, checked before any read', async () => {
  const own = {
    sources: {},
    passage: {refs: ['John.3.16']},
    entries: {keys: ['character:reference']},
    links: {ref: 'John.3.16'},
    occurrences: {key: 'lemma:λόγος'},
    [CHARACTER]: {},
    study: {kind: 'translation', step: 'text', refs: ['John.1.1']},
  };
  const refusal = async (name: string, args: object, names: RegExp) => {
    const before = c.logs.length;
    const refused = await evidence(name, args);
    assert.equal(refused.isError, true, `${name} ${JSON.stringify(args)}`);
    const {error} = JSON.parse(refused.content[0].text);
    assert.equal(error.code, 'guidance');
    assert.match(error.message, names);
    for (const code of Object.values(codes))
      assert.ok(!error.message.includes(code), 'no code in the refusal');
    assert.deepEqual(
      c.logs.slice(before).map(l => [l.tool, l.code, l.d1, l.r2]),
      [[name, 'guidance', undefined, undefined]],
      'one line, no read',
    );
  };
  for (const [name, args] of Object.entries(own)) {
    for (const wrong of [
      {},
      {code: 'theme:000000000000'},
      {code: codes.evidence.toUpperCase() + 'A'},
    ])
      await refusal(name, {...args, ...wrong}, /Call `guidance`/);
    for (const code of Object.values(codes)) {
      const ok = await evidence(name, {...args, code});
      assert.ok(!ok.isError, `${name}: ${ok.content[0].text}`);
    }
  }
  for (const kind of ['explanation', 'guided'] as const) {
    const refs = ['John.1.1'];
    const step = STEPS[kind][0];
    const args = {kind, step, refs, ...(await beforeFor({kind, refs}, step))};
    await refusal(
      'study',
      {...args, code: codes.evidence},
      /`guide_gods_character`/,
    );
    const ok = await evidence('study', {...args, code: codes.explaining});
    assert.ok(!ok.isError, ok.content[0].text);
  }
});

const small = {MAX_RESULT_BYTES: 8000, MIN_SLICE_BYTES: 400};

test('the host path: guidance gives a code, evidence runs with it, and a forced continuation carries it', async () => {
  const code = /`([0-9a-f]{12})`/.exec(await text('guidance'))?.[1];
  assert.ok(code, 'the guidance ends with the code');
  const via = createWorker(GUIDANCE, {keys, deps: () => c.deps(small)});
  const call = async (name: string, args: object) =>
    (await rpc('tools/call', {name, arguments: args}, via)).result as {
      content: {text: string}[];
      isError?: boolean;
    };
  const first = await call('entries', {keys: ['subj:big'], code});
  assert.ok(!first.isError, first.content[0].text);
  const {next} = JSON.parse(first.content[0].text);
  assert.ok(next, 'the small bound forces a continuation');
  const resumed = await call('entries', {cursor: next, code});
  assert.ok(!resumed.isError, resumed.content[0].text);
  const refused = await call('entries', {cursor: next});
  assert.equal(JSON.parse(refused.content[0].text).error.code, 'guidance');
  // A begun explanation goes on with either code.
  const refs = ['John.1.1', 'Mark.12.14-15', 'Gen.1.1', 'Gen.4.8'];
  const study = await call('study', {
    kind: 'explanation',
    step: 'world',
    refs,
    ...(await beforeFor({kind: 'explanation', refs}, 'world')),
    code: codes.explaining,
  });
  const more = JSON.parse(study.content[1].text);
  assert.ok(more.next, 'the step needs a continuation');
  const on = await call('study', {cursor: more.next, code});
  assert.ok(!on.isError, on.content[0].text);
  assert.equal(on.content.length, 1, 'the text comes once');
});

test('tools/list offers guidance first; every evidence tool requires the code and begins with the pointer', async () => {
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
      assert.ok(branch.required?.includes('code'), tool.name);
  }
});

const dir = new URL('../guidance/', import.meta.url);
const FILES: [string, string][] = [
  ['core.md', GUIDANCE.core],
  ['tools.md', GUIDANCE.tools],
  ['gods-character.md', GUIDANCE.godsCharacter],
  ['points.md', GUIDANCE.points],
  ['search.md', GUIDANCE.search],
  ['thing.md', GUIDANCE.thing],
  ['plan.md', GUIDANCE.plan],
  ['check.md', GUIDANCE.check],
  ['conclusion.md', GUIDANCE.conclusion],
  ['study-file.md', GUIDANCE.studyFile],
  ['views.md', GUIDANCE.views],
  ['variants.md', GUIDANCE.variants],
  ['websites.md', GUIDANCE.websites],
  ['presentation.md', GUIDANCE.presentation],
  ...steps.map(
    step => [`steps/${step}.md`, GUIDANCE.steps[step]] as [string, string],
  ),
  ...OWN_STEPS.map(
    name => [`steps/${name}.md`, GUIDANCE.own[name]] as [string, string],
  ),
  ...ROUNDS.map(
    round => [`wisdom/${round}.md`, GUIDANCE.wisdom[round]] as [string, string],
  ),
  ...LAYOUTS.map(
    kind => [`layouts/${kind}.md`, GUIDANCE.layouts[kind]] as [string, string],
  ),
  ...LESSONS.map(
    step =>
      [`layouts/explanation/${step}.md`, GUIDANCE.lessons[step]] as [
        string,
        string,
      ],
  ),
  ['layouts/explanation/check.md', GUIDANCE.lessonCheck],
  ['layouts/translation/check.md', GUIDANCE.translationCheck],
  ...SOURCE_RULES.map(
    id => [`sources/${id}.md`, GUIDANCE.sources[id]] as [string, string],
  ),
  ['types/dictionaries.md', GUIDANCE.dictionaries],
];

test('the guidance files are exactly the parts, steps, layouts and source rules, short and without URLs', () => {
  assert.deepEqual(
    readdirSync(dir, {recursive: true, encoding: 'utf8'})
      .filter(f => f.endsWith('.md'))
      .sort(),
    FILES.map(([f]) => f).sort(),
    'every file has a tool and every tool a file',
  );
  for (const [file, text] of FILES) {
    const limit =
      {'core.md': 7, 'tools.md': 8, 'plan.md': 8}[file] ??
      (file.startsWith('sources/')
        ? 5
        : file.startsWith('steps/') && !file.endsWith('/text.md')
          ? 4
          : 6);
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
  const gated = {code: codes.explaining};
  let examples = 0;
  for (const [file, text] of FILES)
    for (const span of spans(text)) {
      const [, name, args] = span.match(CALL) ?? [];
      if (!name || (!args && !TOOLS.has(name))) continue;
      assert.ok(TOOLS.has(name), `${file}: \`${span}\` names no tool`);
      if (!args) continue;
      examples++;
      const parsed = JSON.parse(args) as Record<string, unknown>;
      if (guideTools(GUIDANCE).some(guide => guide.name === name)) {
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
  assert.ok(examples >= 8, `${examples} example calls`);
});

test('guide_gods_character: the rules once and first, the reference in one slice sequence, the second code last', async () => {
  // The stored reference, larger than several responses.
  const stored = (await c.follow('entries', {keys: ['subj:big']}))
    .flatMap(b => b.entries[0].a)
    .map((a: Json) => a.t ?? JSON.stringify(a))
    .join('');
  const db = c.t.saids.db;
  db.exec(
    "INSERT INTO entry SELECT source_no, 'character:reference', pg, np, v FROM entry WHERE k = 'subj:big'",
  );
  const via = createWorker(GUIDANCE, {keys, deps: () => c.deps(small)});
  const responses: {content: {text: string}[]}[] = [];
  let args: object = {code: codes.evidence};
  for (;;) {
    const {result} = await rpc(
      'tools/call',
      {name: CHARACTER, arguments: args},
      via,
    );
    assert.ok(!result.isError, JSON.stringify(result));
    responses.push(result);
    const total = result.content.reduce(
      (n: number, item: {text: string}) => n + Buffer.byteLength(item.text),
      0,
    );
    assert.ok(total <= small.MAX_RESULT_BYTES, `${total} bytes`);
    const {next, code} = JSON.parse(result.content.at(-1).text);
    assert.equal(code, next ? undefined : codes.explaining, 'the code is last');
    if (!next) break;
    args = {cursor: next, code: codes.evidence};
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
  assert.deepEqual(
    slices.map((a: Json) => a.slice),
    slices.map((_: Json, i: number) => [i + 1, slices.length]),
    'sequential i under one n',
  );
  assert.equal(slices.map((a: Json) => a.t).join(''), stored);
  db.exec("DELETE FROM entry WHERE k = 'character:reference'");
  const {body, preface} = await c.call(CHARACTER, {});
  assert.deepEqual(body.missing, [['character:reference', 'none']]);
  assert.equal(body.code, codes.explaining, 'without the reference too');
  assert.equal(preface, GUIDANCE.godsCharacter);
});

test('the credits page gives every credit, which links its provider and every licence of the registered rights', () => {
  const records = (name: string) =>
    JSON.parse(
      readFileSync(
        new URL(`../../../collection/licences/${name}.json`, import.meta.url),
        'utf8',
      ),
    ).scopes as {inputs: string[]; licence_url?: string}[];
  for (const credits of [SOURCE_CREDITS, FULL_CREDITS])
    assert.deepEqual(
      Object.keys(credits).sort(),
      Object.keys(SOURCE_USES).sort(),
    );
  const page = new URL('../../../CREDITS.md', import.meta.url);
  assert.deepEqual(
    readFileSync(page, 'utf8')
      .split('\n')
      .filter(line => line.startsWith('- ')),
    Object.entries(FULL_CREDITS).map(
      ([id, credit]) => `- **${creditOf(id, '{}')}:** ${credit}`,
    ),
  );
  assert.ok(creditsEnd(pkg.version).includes('/blob/main/CREDITS.md)'));
  for (const [id, credit] of Object.entries(FULL_CREDITS)) {
    const {licences, cite} = MODULES.get(id)!.source;
    const links = credit.match(/\]\((https:[^)]+)\)/g) ?? [];
    let licensed = 0;
    for (const {record, input, excluded} of licences) {
      if (excluded) continue;
      const scopes = records(record).filter(
        scope => !input || scope.inputs.includes(input),
      );
      for (const {licence_url} of scopes)
        if (licence_url) {
          licensed++;
          assert.ok(
            credit.includes(`](${licence_url})`),
            `${id} ${licence_url}`,
          );
        }
    }
    assert.ok(links.length > (licensed ? 1 : 0), `${id} links its provider`);
    const given = creditOf(id, JSON.stringify(cite))!;
    assert.doesNotMatch(given, /[{}]/, id);
  }
  const cite = JSON.stringify({c: "God's Character, version 0.4, from x"});
  assert.match(creditOf('character-study', cite)!, /, version 0\.4 \(/);
  assert.doesNotMatch(creditOf('character-study', '{}')!, /version/);
});
