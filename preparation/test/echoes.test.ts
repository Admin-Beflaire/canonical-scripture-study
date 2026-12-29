/** The echoes, on synthetic verses under the labels of Genesis and Exodus. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords, serializeObject} from '@css/contracts/src/data/index.ts';
import type {Rec} from '../src/context.ts';
import {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, instance} from './harness.ts';
import {NRSVA} from '../src/common/nrsva.ts';
import {COLUMNS, TAHOT_HEADER} from '../src/readers/step-tagged.ts';

const {adapter} = MODULES.get('echoes')!;
const FORM = 'שלום';
const [WORK, BLESS, COMMON, YAHWEH] = [4399, 1288, 6213, 3068];

const row = (label: string, no: number, number: number, grammar: string) => {
  const tag = `H${String(number).padStart(4, '0')}`;
  const cells = [
    `${label}#${String(no).padStart(2, '0')}=L`,
    FORM,
    '',
    '',
    `{${tag}}`,
    grammar,
    '',
    '',
    '',
    '',
    '',
    `{${tag}=${FORM}${number}=gloss}`,
  ];
  return [...cells, ...Array<string>(COLUMNS - cells.length).fill('')].join(
    '\t',
  );
};

/** Every verse of two books has a word of its own and a common one; `more` adds words. */
function input(more: Readonly<Record<string, number[]>>, book = 'Exo') {
  let own = 5000;
  const lines = [
    ['Gen', 'Gen'],
    ['Exod', book],
  ].flatMap(([osis, step]) =>
    NRSVA[osis].flatMap(([chapter, verses]) =>
      verses.flatMap(verse => {
        const label = `${step}.${chapter}.${verse}`;
        own += 1;
        const numbers = [
          own % 9000,
          COMMON,
          ...(more[`${osis}.${chapter}.${verse}`] ?? []),
        ];
        return numbers.map((number, i) =>
          row(label, i + 1, number, number === YAHWEH ? 'HNpt' : 'HNcmsa'),
        );
      }),
    ),
  );
  // A Hebrew verse more than the reader's chapter has, under the label of the last.
  if (more['Exod.40.39'])
    lines.push(
      ...more['Exod.40.39'].map((number, i) =>
        row(`${book}.40.38(40.39)`, i + 1, number, 'HNcmsa'),
      ),
    );
  return new Map([
    [
      'tahot-gen-deu.txt',
      new TextEncoder().encode([TAHOT_HEADER, ...lines, ''].join('\n')),
    ],
  ]);
}

const byVerse = (inputs: ReadonlyMap<string, Uint8Array>) =>
  new Map(
    adapter
      .map(adapter.read(inputs))
      .flatMap(({records}) => records)
      .map(({record}) => [String(record.id).split('/')[1], record]),
  );

const inputs = input({
  'Gen.2.2': [WORK, BLESS],
  'Gen.2.3': [WORK, 7673],
  // Too near to be another place and too weak alone; one word alone.
  'Gen.2.9': [WORK, BLESS],
  'Gen.40.1': [BLESS],
  'Exod.39.42': [WORK, 7673],
  'Exod.39.43': [WORK, BLESS],
  // The name of God joins nothing.
  'Gen.20.1': [YAHWEH, COMMON],
  'Exod.3.4': [YAHWEH, COMMON],
});

test('words that return together lead from each place to the other', () => {
  const echoes = byVerse(inputs);
  assert.deepEqual([...echoes.keys()], ['Gen.2.2', 'Exod.39.42']);
  const there = echoes.get('Gen.2.2')!;
  assert.deepEqual(there.p, [
    {s: 'Gen.2.2-Gen.2.3', n: ['Gen.2.2', 'Gen.2.3']},
  ]);
  const [[place, score, pairs]] = there.to as [string, number, string[][]][];
  assert.equal(place, 'Exod.39.42-Exod.39.43');
  assert.ok(score >= 50);
  assert.deepEqual(pairs, [
    ['Gen.2.2', 'Exod.39.43', `${FORM}${BLESS} ${FORM}${WORK}`],
    ['Gen.2.3', 'Exod.39.42', `${FORM}7673 ${FORM}${WORK}`],
  ]);
  const back = echoes.get('Exod.39.42')!.to as [string, number, string[][]][];
  assert.deepEqual(
    back.map(([to]) => to),
    ['Gen.2.2-Gen.2.3'],
  );
  assert.deepEqual(back[0][2][0].slice(0, 2), ['Exod.39.42', 'Gen.2.3']);
});

test('echoes read back from storage agree with the text, and a change is found', () => {
  const elements = adapter.read(inputs);
  const stored = new Map(
    adapter
      .map(elements)
      .map(({key, records}): [string, Rec[]] => [
        key,
        readRecords(serializeObject(records)).map(({record}) => record),
      ]),
  );
  assert.deepEqual(adapter.check(elements, stored), []);
  [...stored.values()][0][0].to = [];
  assert.match(adapter.check(elements, stored)[0].detail!, /^to: /);
});

test('inputs without an echo are refused', () => {
  assert.throws(
    () => adapter.read(input({})),
    (error: unknown) => error instanceof OpError && error.code === 'spec',
  );
});

test('the echoes are indexed, also where two Hebrew verses have one label', async () => {
  const [body] = input({
    'Exod.40.38': [2001, 2002],
    'Exod.40.39': [2003, 2004],
    'Gen.10.1': [2001, 2002],
    'Gen.30.1': [2003, 2004],
  }).values();
  const t = instance();
  // The other files each hold one verse.
  const others = ['Jos', 'Job', 'Isa'].map((book, i) =>
    [TAHOT_HEADER, row(`${book}.1.1`, 1, 3001 + i, 'HNcmsa'), ''].join('\n'),
  );
  MODULES.get('echoes')!.source.inputs.forEach(({url}, i) =>
    t.web.routes.set(url!, () => new Response(i ? others[i - 1] : body)),
  );
  await t.step('register', 'echoes', {admission: ADMISSION});
  for (const op of ['acquire', 'prepare', 'check', 'index'] as const)
    await t.step(op, 'echoes');
  assert.equal(t.present('echoes', t.saids.db), true);
  const last = readRecords(
    t.evidence.objects.get('art/echoes/Exod.40.ndjson')!,
  );
  assert.deepEqual(
    last.map(({record}) => [
      record.id,
      (record.to as [string][]).map(([to]) => to).sort(),
    ]),
    [['note:echoes/Exod.40.38', ['Gen.10.1', 'Gen.30.1']]],
  );
});
