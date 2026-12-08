import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_VERSIONS,
  protocolHandler,
} from '../../packages/shared/src/platform.ts';
import {
  GUIDANCE_VERSION,
  DISCOVERY,
  SKILLS,
  STUDY_INSTRUCTIONS,
} from '../../services/study/src/guidance.ts';
import {STUDY_SCHEMA, studyServer} from '../../services/study/src/mcp.ts';
import {compareUtf8} from '../../services/study/src/read/bytes.ts';
import {limitsFor} from '../../services/study/src/read/budget.ts';
import {ReadError} from '../../services/study/src/read/states.ts';
import {
  encodeContinuation,
  resumeContinuation,
} from '../../services/study/src/results/continuation.ts';
import {normalizeKey} from '../../services/study/src/scope/keys.ts';
import {
  candidateUnits,
  parseReference,
} from '../../services/study/src/scope/references.ts';
import {call as rpc} from '../shared/mcp-call.ts';
import {directFixture} from './direct-fixture.ts';

const state = (expected: string) => (error: unknown) =>
  error instanceof ReadError && error.state === expected;

test('references parse into native unit candidates; unknown books and bad ranges are refused', () => {
  assert.deepEqual(parseReference('Gen 1:1-2:3'), {
    text: 'Gen 1:1-2:3',
    book: 'Gen',
    from: {chapter: 1, verse: 1},
    to: {chapter: 2, verse: 3},
  });
  assert.deepEqual(parseReference('Genesis 1').to, {chapter: 1, verse: null});
  assert.equal(parseReference('Mt 5:3-12').book, 'Mat');
  assert.equal(parseReference('1 John 1:1').book, '1Jn');
  assert.equal(parseReference('II Kings 2').book, '2Ki');
  assert.equal(parseReference('Psalm 119').book, 'Psa');
  assert.deepEqual(candidateUnits(parseReference('Mt 5:3-5')), [
    'Mat.5.3',
    'Mat.5.4',
    'Mat.5.5',
  ]);
  assert.equal(candidateUnits(parseReference('Gen 1-2')).length, 360);
  for (const bad of [
    'Hezekiah 1:1',
    'Gen 2:1-1:3',
    'Gen 1:5-3',
    'Gen 1-4',
    'nonsense',
    '',
  ])
    assert.throws(
      () => parseReference(bad),
      /reference|book|order|chapters|text/i,
      bad,
    );
});

test('host keys are normalized like the stored keys', () => {
  assert.equal(normalizeKey('word', 'Λόγος'), 'λογοσ');
  assert.equal(normalizeKey('word', 'κἀγώ'), 'καγω');
  assert.equal(normalizeKey('lemma', 'δειλιν\u1f79ς'), 'δειλινός');
  assert.equal(normalizeKey('lemma', ' G2532 '), 'G2532');
  const pointed = String.fromCodePoint(
    0x5d1,
    0x5bc,
    0x5b0,
    0x5e8,
    0x5b5,
    0x5d0,
    0x5e9,
    0x5c1,
    0x5b4,
    0x596,
    0x5d9,
    0x5ea,
  );
  assert.equal(
    normalizeKey('form', pointed),
    pointed.replace(String.fromCodePoint(0x596), '').normalize('NFC'),
    'accent removed, points kept',
  );
  for (const key of [
    'Love',
    'love',
    "King's",
    'King’s',
    'well-known',
    'e\u0301',
  ]) {
    assert.equal(normalizeKey('word', ` ${key} `), key);
  }
  assert.equal(normalizeKey('lemma', ' H7225 '), 'H7225');
});

test('UTF-8 byte order differs from JavaScript order above U+FFFF', () => {
  assert.ok('\u{10900}' < '\ufb00');
  assert.ok(compareUtf8('\u{10900}', '\ufb00') > 0);
  assert.equal(compareUtf8('a', 'ab') < 0, true);
});

test('read allowances never exceed the configured Platform caps', () => {
  const tight = limitsFor({
    MAX_PAGE_BYTES: 1024,
    REQUEST_BYTES: 3000,
    MAX_D1_CALLS: 3,
    MAX_SUBREQUESTS: 5,
  });
  // One configured call stays free for the closing basis check.
  assert.deepEqual(
    [tight.pageBytes, tight.r2Bytes, tight.d1Calls, tight.r2Reads],
    [1024, 3000, 2, 2],
  );
  assert.throws(
    () => limitsFor({MAX_D1_CALLS: 'many'}),
    state('temporary_failure'),
  );
});

test('malformed, foreign and mismatched continuations are rejected', async () => {
  const workload = {mode: 'passage', references: ['Gen 1']};
  const checks = {passage: () => true};
  const token = await encodeContinuation(workload, {
    op: 'passage',
    pos: {},
    key: null,
  });
  const refused = (value: unknown, work: object = workload) =>
    assert.rejects(
      resumeContinuation(value as string, work, checks),
      state('invalid_request'),
    );
  for (const bad of ['', '***', 'x'.repeat(5000), btoa('{"v":1}')])
    await refused(bad);
  await refused(token.slice(0, -4) + 'AAAA');
  await refused(token, {...workload, references: ['Gen 2']});
});

test('a provider failure is temporary and logged without provider text', async () => {
  const {ask, db} = directFixture();
  db.prepare = () => {
    throw new Error('synthetic provider text');
  };
  const logged = mock.method(console, 'error', () => {});
  try {
    const batch = await ask({mode: 'passage', references: ['Exod 1:1']});
    assert.equal(batch.limitations[0].state, 'temporary_failure');
    assert.equal(batch.scope_bases, undefined);
    const lines = logged.mock.calls.map(call => String(call.arguments[0]));
    assert.equal(lines.length, 1);
    const record = JSON.parse(lines[0]);
    assert.deepEqual(
      [record.tool, record.stage, record.code],
      ['study', 'd1_read', 'temporary_failure'],
    );
    assert.equal(lines[0].includes('synthetic provider text'), false);
  } finally {
    logged.mock.restore();
  }
});

test('both tools work on the baseline protocol, read-only, with guidance sent on initialize', async () => {
  const {env} = directFixture();
  const handler = protocolHandler(() => studyServer(env, false), false);
  const init = await rpc(handler, 'initialize', {
    protocolVersion: LEGACY_VERSIONS[0],
    capabilities: {},
    clientInfo: {name: 'host', version: '1'},
  });
  assert.equal(init.result.instructions, STUDY_INSTRUCTIONS);
  const {result} = await rpc(handler, 'tools/list');
  assert.deepEqual(result.tools.map((t: {name: string}) => t.name).sort(), [
    'get_guidance',
    'study',
  ]);
  for (const tool of result.tools)
    assert.equal(tool.annotations.readOnlyHint, true, tool.name);
  for (const lookup of ['commentary', 'background'] as const) {
    assert.ok(
      STUDY_SCHEMA.properties.search_leads.items.properties.lookup.enum.includes(
        lookup,
      ),
    );
    assert.ok(DISCOVERY.includes(lookup));
  }
  const skill_code = SKILLS.find(s => s.modes.includes('passage'))!.code;
  const call = (references: string[]) =>
    rpc(handler, 'tools/call', {
      name: 'study',
      arguments: {mode: 'passage', references, skill_code},
    });
  const batch = JSON.parse((await call(['Exod 1:1'])).result.content[0].text);
  assert.equal(batch.evidence[0].reader_reference, 'Exod.1.1');
  assert.equal(batch.guidance_version, GUIDANCE_VERSION);
  assert.equal((await call(['Nowhere 1:1'])).result.isError, true);
  const invalid = await rpc(handler, 'tools/call', {
    name: 'study',
    arguments: {mode: 'sermon'},
  });
  assert.ok(invalid.error || invalid.result.isError);
  await handler.close();
});
