/** The echoes, on synthetic verses under the labels of Genesis, Exodus, John and Acts. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords, serializeObject} from '@css/contracts/src/data/index.ts';
import type {Adapter, Rec} from '../src/context.ts';
import {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, instance} from './harness.ts';
import {NRSVA} from '../src/common/nrsva.ts';
import {
  COLUMNS,
  TAGNT_HEADER,
  TAHOT_HEADER,
} from '../src/readers/step-tagged.ts';

const {adapter: old} = MODULES.get('echoes')!;
const {adapter: later} = MODULES.get('echoes-nt')!;
const FORM = 'שלום';
const [WORK, BLESS, COMMON, YAHWEH] = [4399, 1288, 6213, 3068];

const line = (cells: string[]) =>
  [...cells, ...Array<string>(COLUMNS - cells.length).fill('')].join('\t');
const place = (label: string, no: number, type: string) =>
  `${label}#${String(no).padStart(2, '0')}=${type}`;
/** A word by its number; with a letter, and for a name its bearer: `5869B`, `3063G»Judah@Gen.29.35-Rev`. */
type Tag = number | string;
const digits = (tag: Tag) => String(tag).split('»')[0].padStart(4, '0');
const bearer = (tag: Tag) => /».*/.exec(String(tag))?.[0] ?? '';

const hebrew = (label: string, no: number, number: Tag) => {
  const tag = `H${digits(number)}`;
  const grammar =
    number === YAHWEH ? 'HR/Npt' : bearer(number) ? 'HR/Npm' : 'HR/Ncmsa';
  return line([
    place(label, no, 'L'),
    FORM,
    '',
    '',
    `H9005/{${tag}}`,
    grammar,
    ...Array<string>(5).fill(''),
    `H9005=ל=to/{${tag}=${FORM}${parseInt(digits(number))}=gloss${bearer(number)}}`,
  ]);
};

const [BE, GREEK] = ['εἰμί', 'λόγος'];
/** From these numbers on a word stands in few critical editions, and only in later ones. */
const [FEW, LATER] = [8900, 9000];
const typeOf = (tag: Tag) => {
  const number = parseInt(digits(tag));
  return number < FEW ? 'NKO' : number < LATER ? 'no' : 'K';
};
const greek = (label: string, no: number, number: Tag) =>
  line([
    place(label, no, typeOf(number)),
    `${GREEK} (logos)`,
    '',
    `G${digits(number)}=N-NSM`,
    `${number === 1511 ? BE : `${GREEK}${parseInt(digits(number))}`}=gloss`,
    'NA28',
    ...Array<string>(3).fill(''),
    bearer(number),
  ]);

type Words = Readonly<Record<string, Tag[]>>;

/** Every verse of two books has a word of its own and a common one; `more` adds words. */
function file(
  books: readonly (readonly [string, string])[],
  header: string,
  row: (label: string, no: number, number: Tag) => string,
  more: Words,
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

const oldInput = (words: Words) =>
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
        words,
      ),
    ],
  ]);
const laterInput = (words: Words) =>
  new Map([
    [
      'tagnt-mat-jhn.txt',
      file(
        [
          ['John', 'Jhn'],
          ['Acts', 'Act'],
        ],
        TAGNT_HEADER,
        greek,
        words,
      ),
    ],
  ]);

type Echo = [string, number, [string, string, string, number, 'parallel'?][]];

const byVerse = (adapter: Adapter, inputs: ReadonlyMap<string, Uint8Array>) =>
  new Map(
    adapter
      .map(adapter.read(inputs))
      .flatMap(({records}) => records)
      .map(({record}) => [String(record.id).split('/')[1], record]),
  );

const OLD: Words = {
  'Gen.2.2': [WORK, BLESS],
  'Gen.2.3': [WORK, 7673],
  // Too near to be another place; one word alone.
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
  'John.16.1': [8901, 8902],
  'Acts.15.1': [8901, 8902],
  // Words of later editions only, and forms of `be`.
  'John.8.1': [9001, 9002],
  'Acts.20.1': [9001, 9002],
  'John.12.1': [1511, 3141],
  'Acts.2.1': [1511, 3141],
};
const inputs = oldInput(OLD);

test('words that return together lead from each place to the other', () => {
  const echoes = byVerse(old, inputs);
  assert.deepEqual(
    [...echoes].map(([verse, {to}]) => [verse, (to as Echo[]).map(([x]) => x)]),
    [
      ['Gen.2.2', ['Exod.39.42-Exod.39.43']],
      ['Gen.2.9', ['Exod.39.43']],
      ['Exod.39.42', ['Gen.2.2-Gen.2.3']],
      ['Exod.39.43', ['Gen.2.9']],
    ],
  );
  const there = echoes.get('Gen.2.2')!;
  assert.deepEqual(there.p, [
    {s: 'Gen.2.2-Gen.2.3', n: ['Gen.2.2', 'Gen.2.3']},
  ]);
  const [[place, score, pairs]] = there.to as Echo[];
  assert.equal(place, 'Exod.39.42-Exod.39.43');
  assert.ok(score >= 50);
  assert.deepEqual(
    pairs.map(pair => pair.slice(0, 3)),
    [
      ['Gen.2.2', 'Exod.39.43', `${FORM}${BLESS} ${FORM}${WORK}`],
      ['Gen.2.3', 'Exod.39.42', `${FORM}7673 ${FORM}${WORK}`],
    ],
  );
  const parts = pairs.map(([, , , part]) => part);
  assert.ok(Math.abs(parts[0] + parts[1] - score) <= 1);
  const back = echoes.get('Exod.39.42')!.to as Echo[];
  assert.deepEqual(
    back.map(([to]) => to),
    ['Gen.2.2-Gen.2.3'],
  );
  assert.deepEqual(back[0][2][0].slice(0, 2), ['Exod.39.42', 'Gen.2.3']);
});

test('the New Testament is compared by the words of its critical text', () => {
  const echoes = byVerse(later, laterInput(NEW));
  assert.deepEqual(
    [...echoes.keys()],
    ['John.3.5', 'John.16.1', 'Acts.10.47', 'Acts.15.1'],
  );
  assert.equal(echoes.get('John.3.5')!.id, 'note:echoes-nt/John.3.5');
  assert.deepEqual(
    (echoes.get('Acts.10.47')!.to as [string][]).map(([to]) => to),
    ['John.3.5'],
  );
});

test('a weaker echo between the same places leaves what only it has', () => {
  const [strong, other, weak] = [
    [2001, 2002, 2003],
    [2004, 2005, 2006],
    [2007, 2008],
  ];
  const echoes = byVerse(
    later,
    laterInput({
      // The strongest echo: both ends of the scene in Acts.
      'Acts.10.5': strong,
      'Acts.10.13': other,
      'John.3.15': other,
      'John.3.16': strong,
      // Two words that stand elsewhere too: no echo alone, but one with its neighbour.
      'Acts.10.8': weak,
      'John.3.5': weak,
      'John.15.1': weak,
      'Acts.20.1': weak,
    }),
  );
  const pairs = (echoes.get('John.3.5')?.to as Echo[]).flatMap(([, , shared]) =>
    shared.map(([x, y]) => `${x} ${y}`),
  );
  assert.ok(pairs.includes('John.3.5 Acts.10.8'));
  assert.ok(pairs.includes('John.3.16 Acts.10.5'));
  assert.ok(pairs.includes('John.3.15 Acts.10.13'));
  assert.equal(new Set(pairs).size, pairs.length);
});

/** The places that the echoes of a verse lead to. */
const places = (echoes: ReadonlyMap<string, Rec>, verse: string) =>
  ((echoes.get(verse)?.to ?? []) as Echo[]).map(([to]) => to);

test('words and names that only look the same are no echo', () => {
  const judah = (first: string) => `3063G»Judah@${first}-Rev`;
  const others = ['Ezr.2.40', 'Ezr.9.9', 'Ezr.10.23', 'Neh.12.8'];
  const esau = (first: string) => `6215G»Esau@${first}`;
  const words: Words = {
    // The eye and the spring; the letter G stands for a spring too.
    'Gen.2.2': [2001, '5869A'],
    'Gen.40.1': [2001, '5869'],
    'Exod.10.1': [2001, '5869B'],
    'Exod.30.1': [2001, '5869G'],
    // A name with five bearers, and one with two.
    'Gen.10.1': [2002, judah('Gen.29.35')],
    'Exod.20.1': [2002, judah('Gen.29.35')],
    'Exod.3.1': [2002, judah(others[0])],
    ...Object.fromEntries(
      others.map((first, i) => [`Gen.${20 + i}.1`, [judah(first)]]),
    ),
    'Gen.15.1': [2003, esau('Gen.25.25-Heb')],
    'Exod.15.1': [2003, esau('Gen.36.40-Mal')],
  };
  const echoes = byVerse(old, oldInput(words));
  assert.deepEqual(places(echoes, 'Gen.2.2'), ['Gen.40.1']);
  assert.deepEqual(places(echoes, 'Exod.10.1'), ['Exod.30.1']);
  assert.deepEqual(places(echoes, 'Gen.10.1'), ['Exod.20.1']);
  assert.deepEqual(places(echoes, 'Exod.3.1'), []);
  assert.deepEqual(places(echoes, 'Gen.15.1'), ['Exod.15.1']);
  // Two further words under one number, each with letters of its own.
  const three = byVerse(
    old,
    oldInput({
      'Gen.2.2': [2001, '1481A'],
      'Gen.40.1': [2001, '1481B'],
      'Exod.10.1': [2001, '1481C'],
      'Exod.30.1': [2001, '1481C'],
    }),
  );
  assert.deepEqual([...three.keys()], ['Exod.10.1', 'Exod.30.1']);
  const john = (first: string) => `2491G»John@${first}`;
  const greekEchoes = byVerse(
    later,
    laterInput({
      'John.3.5': [5204, john('Mat.3.1')],
      'Acts.10.47': [5204, john('Mat.3.1')],
      'Acts.20.1': [5204, john('Mat.4.21')],
      'John.12.1': [john('Act.4.6')],
      'John.13.1': [john('Act.12.12')],
      'John.14.1': [john('Mat.16.17')],
    }),
  );
  assert.deepEqual(places(greekEchoes, 'John.3.5'), ['Acts.10.47']);
});

test('a word that TAHOT gives the form of another has its own', () => {
  const words = [1247, 1419, 5145, 5400, 8042, WORK];
  const there = byVerse(
    old,
    oldInput({'Gen.2.2': words, 'Exod.39.43': words}),
  ).get('Gen.2.2')!.to as Echo[];
  assert.deepEqual(
    there[0][2][0][2]
      .split(' ')
      .map(form => form.replace(/[\u0591-\u05c7]/g, ''))
      .sort(),
    ['בר', 'גדול', 'נזר', 'נשק', 'שמאלי', `${FORM}${WORK}`].sort(),
  );
});

test('two rare words weigh more than three that stand in many verses', () => {
  const usual = [2001, 2002, 2003];
  const words: Record<string, Tag[]> = {
    'Gen.2.2': [2004, 2005],
    'Exod.10.1': [2004, 2005],
    'Gen.10.1': usual,
    'Exod.20.1': usual,
  };
  // Each of the three also stands alone in sixty verses.
  usual.forEach((word, i) => {
    for (let verse = 1; verse <= 20; verse++)
      for (const chapter of [24, 41, 47])
        (words[`Gen.${chapter}.${verse}`] ??= []).push(
          ...(verse % 3 === i ? [word] : []),
        );
  });
  const echoes = byVerse(old, oldInput(words));
  const score = (verse: string) => (echoes.get(verse)!.to as Echo[])[0][1];
  assert.ok(score('Gen.2.2') > score('Gen.10.1'));
});

test('words that always stand together weigh less than words that seldom do', () => {
  const words: Record<string, Tag[]> = {
    'Gen.2.2': [2001, 2002],
    'Exod.10.1': [2001, 2002],
    'Gen.10.1': [2003, 2004],
    'Exod.20.1': [2003, 2004],
  };
  // Each of the four stands in as many verses.
  for (let verse = 1; verse <= 20; verse++) {
    words[`Gen.24.${verse}`] = [2001, 2002];
    words[`Gen.41.${verse}`] = [2003];
    words[`Gen.47.${verse}`] = [2004];
  }
  const echoes = byVerse(old, oldInput(words));
  const score = (verse: string, to: string) =>
    (echoes.get(verse)!.to as Echo[]).find(([place]) => place === to)![1];
  assert.ok(score('Gen.10.1', 'Exod.20.1') > score('Gen.2.2', 'Exod.10.1'));
});

test('a passage that tells the same in the same order is marked', () => {
  const [one, two] = [
    [2001, 2002, 2003],
    [2004, 2005, 2006],
  ];
  const mark = (words: Words) =>
    (byVerse(old, oldInput(words)).get('Gen.2.2')!.to as Echo[])[0][2].map(
      ([, , , , parallel]) => parallel,
    );
  const none = [undefined, undefined];
  const here = {'Gen.2.2': one, 'Gen.2.3': two};
  assert.deepEqual(mark({...here, 'Exod.5.1': one, 'Exod.5.4': two}), [
    'parallel',
    'parallel',
  ]);
  assert.deepEqual(mark({...here, 'Exod.5.1': two, 'Exod.5.4': one}), none);
  assert.deepEqual(mark({...here, 'Exod.5.1': one}), [undefined]);
  // The same words in verses with much else.
  const more = Array.from({length: 6}, (_, i) => 3001 + i);
  const long = {
    'Gen.2.2': [...one, ...more],
    'Gen.2.3': [...two, ...more.map(word => word + 10)],
    'Exod.5.1': [...one, ...more.map(word => word + 20)],
    'Exod.5.4': [...two, ...more.map(word => word + 30)],
  };
  assert.deepEqual(mark(long), none);
});

test('echoes read back from storage agree with the text, and a change is found', () => {
  const elements = old.read(inputs);
  const stored = new Map(
    old
      .map(elements)
      .map(({key, records}): [string, Rec[]] => [
        key,
        readRecords(serializeObject(records)).map(({record}) => record),
      ]),
  );
  assert.deepEqual(old.check(elements, stored), []);
  [...stored.values()][0][0].to = [];
  assert.match(old.check(elements, stored)[0].detail!, /^to: /);
});

test('a text without an echo is refused', () => {
  const spec = (error: unknown) =>
    error instanceof OpError && error.code === 'spec';
  assert.throws(() => old.read(oldInput({})), spec);
  assert.throws(() => later.read(laterInput({})), spec);
});

test('the echoes are indexed, also where two Hebrew verses have one label', async () => {
  const [body] = oldInput({
    'Exod.40.38': [2001, 2002],
    'Exod.40.39': [2003, 2004],
    'Gen.10.1': [2001, 2002],
    'Gen.30.1': [2003, 2004],
  }).values();
  const t = instance();
  // The other files each hold one verse.
  const one = (header: string, line: string) => [header, line, ''].join('\n');
  const others = [
    one(TAHOT_HEADER, hebrew('Jos.1.1', 1, 3001)),
    one(TAHOT_HEADER, hebrew('Job.1.1', 1, 3002)),
    one(TAHOT_HEADER, hebrew('Isa.1.1', 1, 3003)),
  ];
  const bodies = [body, ...others];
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
