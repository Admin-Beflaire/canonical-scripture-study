import test from 'node:test';
import assert from 'node:assert/strict';
import {protocolHandler} from '../../packages/shared/src/platform.ts';
import {skillFile} from '../../packages/shared/src/skills.ts';
import {MODES, study, type Mode} from '../../services/study/src/coordinator.ts';
import {guidance, SKILLS} from '../../services/study/src/guidance.ts';
import {studyServer} from '../../services/study/src/mcp.ts';
import {call} from '../shared/mcp-call.ts';
import {readSkills} from '../shared/mcp-skills.ts';
import {directFixture} from './direct-fixture.ts';

const HEB = 'stepbible-tahot:aaaaaaaaaaaa';

const NAMES = [
  'comparison',
  'conclusion-check',
  'exegesis',
  'source-inspection',
  'theme',
  'translation',
  'word-study',
];
const CODE = /Skill code: (\S+)\n/;

type Handler = ReturnType<typeof protocolHandler>;

function server(enhancements = false) {
  const fixture = directFixture();
  const handler = protocolHandler(
    () => studyServer(fixture.env, enhancements),
    enhancements,
  );
  return {...fixture, handler};
}

async function tool(handler: Handler, name: string, args: object) {
  const {result} = await call(handler, 'tools/call', {name, arguments: args});
  return {
    isError: result.isError === true,
    data: JSON.parse(result.content[0].text),
  };
}

/** The code as a host without skill support reads it: from the end of the topic. */
async function codeFor(handler: Handler, mode: Mode) {
  const {name} = SKILLS.find(skill => skill.modes.includes(mode))!;
  const {data} = await tool(handler, 'get_guidance', {topic: name});
  return CODE.exec(data.text)![1];
}

/** What a successful call returns besides the gate: the same result as the study without it. */
async function ungated(request: Parameters<typeof study>[1]) {
  const result = await study(directFixture().env, request);
  return JSON.parse(JSON.stringify(result));
}

/** The verses of a result, with the role each has in it. */
const verses = (data: {
  evidence: {kind: string; reader_reference?: string; role?: string}[];
}) =>
  data.evidence
    .filter(item => item.kind === 'source_text')
    .map(item => `${item.reader_reference ?? 'native'} ${item.role}`);

/** A request that returns something in this mode. */
function requestFor(mode: Mode, source: string) {
  if (mode === 'conclusion_check') return {mode};
  return mode === 'inspect_source'
    ? {mode, references: ['Exo 1:1'], sources: [source]}
    : {mode, references: ['Exod 1:1'], depth: 'focused'};
}

for (const enhancements of [false, true])
  test(`Study lists exactly its skills, each the text of its topic, newer features ${enhancements ? 'on' : 'off'}`, async () => {
    const {handler} = server(enhancements);
    const skills = await readSkills(
      handler,
      enhancements ? '2026-07-28' : '2025-11-25',
    );
    assert.deepEqual(
      skills.map(skill => skill.name),
      NAMES,
    );
    for (const read of skills) {
      const skill = SKILLS.find(skill => skill.name === read.name)!;
      const {data} = await tool(handler, 'get_guidance', {topic: read.name});
      assert.equal(data.text, skill.text);
      assert.equal(read.file, skillFile({...skill, text: data.text}));
      assert.equal(read.description, skill.description);
    }
    await handler.close();
  });

test('every study mode has one skill, which names the mode, holds the method and ends with its code', () => {
  for (const mode of MODES) {
    const skills = SKILLS.filter(skill => skill.modes.includes(mode));
    assert.equal(skills.length, 1, mode);
    const [skill] = skills;
    assert.ok(skill.text.startsWith('How to work:'), mode);
    assert.ok(skill.text.includes(`"${mode}"`), mode);
    assert.ok(skill.text.includes('Method:\n- Read the wording'), mode);
    assert.equal(CODE.exec(skill.text)![1], skill.code);
    assert.ok(skill.code.startsWith(`${skill.name}-`));
    assert.ok(skill.description.includes(mode), skill.description);
  }
  assert.equal(new Set(SKILLS.map(skill => skill.code)).size, SKILLS.length);
});

for (const mode of MODES)
  test(`${mode}: evidence only with the code of its skill`, async () => {
    const {handler, db} = server();
    const request = requestFor(mode, HEB);
    const needed = SKILLS.find(skill => skill.modes.includes(mode))!;
    const other = SKILLS.find(skill => skill !== needed)!;
    const prepare = db.prepare.bind(db);
    let reads = 0;
    db.prepare = sql => {
      reads++;
      return prepare(sql);
    };
    for (const skill_code of [undefined, other.code, `${needed.name}-0`]) {
      const refused = await tool(handler, 'study', {...request, skill_code});
      assert.equal(refused.isError, true);
      assert.deepEqual(refused.data.evidence, []);
      assert.equal(refused.data.continuation, null);
      const [why] = refused.data.limitations;
      assert.equal(why.state, 'skill_required');
      assert.ok(why.detail.includes(`Read the "${needed.name}" skill`));
      assert.ok(!why.detail.includes(needed.code));
    }
    assert.equal(reads, 0, 'a refused call reads nothing');
    const skill_code = await codeFor(handler, mode);
    const served = await tool(handler, 'study', {...request, skill_code});
    assert.equal(served.isError, false, JSON.stringify(served.data));
    assert.ok(reads > 0);
    assert.deepEqual(served.data, await ungated(request));
    assert.equal(served.data.translation_rules, undefined);
    assert.ok(served.data.scope_bases);
    if (mode === 'conclusion_check') assert.ok(served.data.statement);
    else if (mode === 'inspect_source')
      assert.deepEqual(verses(served.data), ['native requested']);
    else assert.equal(verses(served.data)[0], 'Exod.1.1 requested');
    await handler.close();
  });

test('the code read from a skill file serves the whole study; a refused continuation can be repeated', async () => {
  const {handler} = server();
  const file = (await readSkills(handler)).find(
    skill => skill.name === 'comparison',
  )!.file;
  const skill_code = CODE.exec(file)![1];
  const request = {mode: 'comparison' as const, references: ['2 Sam 11']};
  let continuation: string | null = null;
  const delivered: string[] = [];
  let calls = 0;
  do {
    const args: Parameters<typeof study>[1] = {
      ...request,
      ...(continuation ? {continuation} : {}),
    };
    for (const wrong of [undefined, 'comparison-0']) {
      const refused = await tool(handler, 'study', {
        ...args,
        skill_code: wrong,
      });
      assert.equal(refused.data.limitations[0].state, 'skill_required');
      assert.deepEqual(refused.data.evidence, []);
    }
    const {isError, data} = await tool(handler, 'study', {
      ...args,
      skill_code,
    });
    assert.equal(isError, false);
    assert.deepEqual(data, await ungated(args));
    assert.equal(data.translation_rules, undefined);
    delivered.push(...verses(data));
    continuation = data.continuation;
  } while (continuation && ++calls < 100);
  assert.equal(continuation, null, 'the study is exhausted');
  assert.ok(calls >= 1, 'the study needs a continuation');
  assert.ok(delivered.some(verse => verse.startsWith('2Sam.11.27 ')));
  await handler.close();
});

/** Data without a selected statement: its component is withdrawn. */
function withoutStatement() {
  const {env, db} = directFixture();
  db.sqlite.exec(
    "UPDATE source_component SET withdrawn=1 WHERE id='statement-v1'",
  );
  return env;
}

for (const [name, fixture, limited] of [
  [
    'without a statement',
    withoutStatement,
    [
      {
        state: 'missing_evidence',
        scope: 'statement',
        detail:
          'No approved character-of-God statement is selected. Ordinary sources remain usable.',
      },
    ],
  ],
  ['with a statement', () => directFixture().env, []],
] as const)
  test(`the conclusion check ${name} returns facts and no guidance`, async () => {
    const handler = protocolHandler(() => studyServer(fixture(), false), false);
    const skill_code = await codeFor(handler, 'conclusion_check');
    const {data} = await tool(handler, 'study', {
      mode: 'conclusion_check',
      skill_code,
    });
    assert.deepEqual(Object.keys(data).sort(), [
      'continuation',
      'depth',
      'evidence',
      'guidance_version',
      'language',
      'limitations',
      'mode',
      'scope_bases',
      'statement',
    ]);
    assert.deepEqual(data.limitations, limited);
    assert.equal(data.statement === null, limited.length === 1);
    assert.match(
      guidance('conclusion-check').text,
      /it is never a premise, agreement proves nothing/,
    );
    await handler.close();
  });
