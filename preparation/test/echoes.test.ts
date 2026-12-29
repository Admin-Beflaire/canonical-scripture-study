/** The echoes, on synthetic verses under the labels of Genesis, Exodus, John and Acts. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords, serializeObject} from '@css/contracts/src/data/index.ts';
import type {Rec} from '../src/context.ts';
import {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, instance} from './harness.ts';
import {NRSVA} from '../src/common/nrsva.ts';
import {
  COLUMNS,
  TAGNT_HEADER,
  TAHOT_HEADER,
} from '../src/readers/step-tagged.ts';

const {adapter} = MODULES.get('echoes')!;
const FORM = 'שלום';
const [WORK, BLESS, COMMON, YAHWEH] = [4399, 1288, 6213, 3068];

const line = (cells: string[]) =>
  [...cells, ...Array<string>(COLUMNS - cells.length).fill('')].join('\t');
const place = (label: string, no: number, type: string) =>
  `${label}#${String(no).padStart(2, '0')}=${type}`;
const digits = (number: number) => String(number).padStart(4, '0');

const hebrew = (label: string, no: number, number: number) => {
  const tag = `H${digits(number)}`;
  const grammar = number === YAHWEH ? 'HNpt' : 'HNcmsa';
  return line([
    place(label, no, 'L'),
    FORM,
    '',
    '',
    `{${tag}}`,
    grammar,
    ...Array<string>(5).fill(''),
    `{${tag}=${FORM}${number}=gloss}`,
  ]);
};

const [BE, GREEK] = ['εἰμί', 'λόγος'];
/** A number from `LATER` on stands only in later editions. */
const LATER = 9000;
const greek = (label: string, no: number, number: number) =>
  line([
    place(label, no, number < LATER ? 'NKO' : 'K'),
    `${GREEK} (logos)`,
    '',
    `G${digits(number)}=N-NSM`,
    `${number === 1511 ? BE : `${GREEK}${number}`}=gloss`,
    'NA28',
  ]);

/** Every verse of two books has a word of its own and a common one; `more` adds words. */
function file(
  books: readonly (readonly [string, string])[],
  header: string,
  row: (label: string, no: number, number: number) => string,
  more: Readonly<Record<string, number[]>>,
) {
  let own = 5000;
  const lines = books.flatMap(([osis, step]) =>
    NRSVA[osis].flatMap(([chapter, verses]) =>
      verses.flatMap(verse => {
        own += 1;
        return [
          own % 9000,
          COMMON,
          ...(more[`${osis}.${chapter}.${verse}`] ?? []),
        ].map((number, i) => row(`${step}.${chapter}.${verse}`, i + 1, number));
      }),
    ),
  );
  // A Hebrew verse more than the reader's chapter has, under the label of the last.
  (more['Exod.40.39'] ?? []).forEach((number, i) =>
    lines.push(row('Exo.40.38(40.39)', i + 1, number)),
  );
  return new TextEncoder().encode([header, ...lines, ''].join('\n'));
}

type Words = Readonly<Record<string, number[]>>;
const input = (old: Words, later: Words) =>
  new Map([
    [
      'tahot-gen-deu.txt',
      file(
        [
          ['Gen', 'Gen'],
          ['Exod', 'Exo'],
        ],
        TAHOT_HEADER,
        hebrew,
        old,
      ),
    ],
    [
      'tagnt-mat-jhn.txt',
      file(
        [
          ['John', 'Jhn'],
          ['Acts', 'Act'],
        ],
        TAGNT_HEADER,
        greek,
        later,
      ),
    ],
  ]);

const byVerse = (inputs: ReadonlyMap<string, Uint8Array>) =>
  new Map(
    adapter
      .map(adapter.read(inputs))
      .flatMap(({records}) => records)
      .map(({record}) => [String(record.id).split('/')[1], record]),
  );

const OLD: Words = {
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
};
const NEW: Words = {
  'John.3.5': [5204, 4151],
  'John.3.11': [3141, 3140],
  'Acts.10.47': [5204, 4151],
  // Words of later editions only, and forms of `be`.
  'John.8.1': [9001, 9002],
  'Acts.20.1': [9001, 9002],
  'John.12.1': [1511, 3141],
  'Acts.2.1': [1511, 3141],
};
const inputs = input(OLD, NEW);

test('words that return together lead from each place to the other', () => {
  const echoes = byVerse(inputs);
  assert.deepEqual(
    [...echoes.keys()],
    ['Gen.2.2', 'Exod.39.42', 'John.3.5', 'Acts.10.47'],
  );
  assert.deepEqual(
    (echoes.get('John.3.5')!.to as [string][]).map(([to]) => to),
    ['Acts.10.47'],
  );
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

test('a text without an echo is refused', () => {
  for (const empty of [input({}, NEW), input(OLD, {})])
    assert.throws(
      () => adapter.read(empty),
      (error: unknown) => error instanceof OpError && error.code === 'spec',
    );
});

test('the echoes are indexed, also where two Hebrew verses have one label', async () => {
  const [old, later] = input(
    {
      'Exod.40.38': [2001, 2002],
      'Exod.40.39': [2003, 2004],
      'Gen.10.1': [2001, 2002],
      'Gen.30.1': [2003, 2004],
    },
    NEW,
  ).values();
  const t = instance();
  // The other files each hold one verse.
  const one = (header: string, line: string) => [header, line, ''].join('\n');
  const others = [
    one(TAHOT_HEADER, hebrew('Jos.1.1', 1, 3001)),
    one(TAHOT_HEADER, hebrew('Job.1.1', 1, 3002)),
    one(TAHOT_HEADER, hebrew('Isa.1.1', 1, 3003)),
  ];
  const last = one(TAGNT_HEADER, greek('Rom.1.1', 1, 3004));
  const bodies = [old, ...others, later, last];
  MODULES.get('echoes')!.source.inputs.forEach(({url}, i) =>
    t.web.routes.set(url!, () => new Response(bodies[i])),
  );
  await t.step('register', 'echoes', {admission: ADMISSION});
  for (const op of ['acquire', 'prepare', 'check', 'index'] as const)
    await t.step(op, 'echoes');
  assert.equal(t.present('echoes', t.saids.db), true);
  const stored = readRecords(
    t.evidence.objects.get('art/echoes/Exod.40.ndjson')!,
  );
  assert.deepEqual(
    stored.map(({record}) => [
      record.id,
      (record.to as [string][]).map(([to]) => to).sort(),
    ]),
    [['note:echoes/Exod.40.38', ['Gen.10.1', 'Gen.30.1']]],
  );
});
