/** The Old Testament in the New, on synthetic wording under the labels of real verses. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords, serializeObject} from '@css/contracts/src/data/index.ts';
import type {Rec} from '../src/context.ts';
import type {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {rarityIn, sharedWording} from '../src/common/wording.ts';
import {COLUMNS, STEP_BOOKS, TAGNT_HEADER} from '../src/readers/step-tagged.ts';

const {adapter} = MODULES.get('quotations')!;
const encode = (text: string) => new TextEncoder().encode(text);
/** Stands where the source has quotation wording. */
const WORDING = 'Synthetic wording';
/** Greek letters for a number, so that every word is a word of its own. */
const word = (n: number) =>
  'λ' + [...String(n)].map(d => 'αβγδεζηθικ'[Number(d)]).join('') + 'ς';

const line = (cells: string[]) =>
  [...cells, ...Array<string>(COLUMNS - cells.length).fill('')].join('\t');
const CODES = Object.fromEntries(
  Object.entries(STEP_BOOKS).map(([code, book]) => [book, code]),
);

const GRAMMAR: Record<string, string> = {P: 'PREP', N: 'N-NSM-P'};
type Words = Record<string, readonly (number | string)[]>;

/** TAGNT rows; a word given as text brings its own kind: later `K:7`, a preposition `P:8`, a name `N:9`. */
const greek = (all: Words) =>
  Object.entries(all).flatMap(([label, words]) => {
    const [book, ...rest] = label.split('.');
    return words.map((given, i) => {
      const [kind, n] =
        typeof given === 'string' ? given.split(':') : ['', String(given)];
      const place = [CODES[book], ...rest].join('.');
      return line([
        `${place}#${String(i + 1).padStart(2, '0')}=${kind === 'K' ? 'K' : 'NKO'}`,
        `${word(Number(n))} (x)`,
        '',
        `G1000=${GRAMMAR[kind] ?? 'N-NSM'}`,
        `${word(Number(n))}${kind === 'P' ? '' : ' (2)'}=gloss`,
        'NA28',
      ]);
    });
  });

const feature = (values: readonly string[]) =>
  `@node\n@name=test\n\n${values.join('\n')}\n`;

/** Verses without a shared word, so that a word in two verses is rare. */
const FILLER: Words = Object.fromEntries(
  Array.from({length: 400}, (_, i) => [
    `Job.${Math.floor(i / 20) + 1}.${(i % 20) + 1}`,
    [10_000 + i],
  ]),
);

function inputs(
  {
    step = [],
    plant = [],
    a,
    b,
  }: Partial<Record<'step' | 'plant', string[][]>> & {
    a: Words;
    b: Words;
  },
  lines: object[] = [],
) {
  const rows = Object.entries({...b, ...FILLER}).flatMap(([label, words]) =>
    words.map(n => [...label.split('.'), word(Number(n))]),
  );
  const [first, ...others] = greek(a);
  const files: Record<string, string> = {
    'ot_in_nt_refs.json': JSON.stringify(step),
    'quotations_range.json': JSON.stringify(
      plant.map(([x, y, source = 'kalvesmaki.com']: string[]) => ({
        scripture_reference: x,
        quoted_from: y,
        source,
      })),
    ),
    'tagnt-mat-jhn.txt': [TAGNT_HEADER, first, ''].join('\n'),
    'tagnt-act-rev.txt': [TAGNT_HEADER, ...others, ''].join('\n'),
    'book.tf': feature(rows.map(([x]) => x)),
    'chapter.tf': feature(rows.map(([, x]) => x)),
    'verse.tf': feature(rows.map(([, , x]) => x)),
    'word.tf': feature(rows.map(([, , , x]) => x)),
    'lex_utf8.tf': feature(rows.map(([, , , x]) => x)),
    'subverse.tf': feature(rows.map(() => '')),
    'morphology.tf': feature(rows.map(() => 'C')),
    'strongs.tf': feature(rows.map(() => '')),
    'correspondences.ndjson': lines.map(l => JSON.stringify(l) + '\n').join(''),
  };
  return new Map(
    Object.entries(files).map(([name, text]) => [name, encode(text)]),
  );
}

const found = (...args: Parameters<typeof inputs>) =>
  adapter
    .map(adapter.read(inputs(...args)))
    .flatMap(({records}) => records.map(({record}) => record as Rec));
const brief = (records: Rec[]) =>
  records.map(({id, t, ev}) => [t, id, ev] as const);
const text = (...numbers: number[]) => numbers.map(word).join(' ');

test('the best alignment counts rare words, keeps their order and lets a few others between', () => {
  const rarity = () => 4;
  const shared = (a: string, b: string) =>
    sharedWording([...a], [...b], rarity);
  assert.deepEqual(shared('abcd', 'xabcdy'), {score: 16, at: [0, 1, 2, 3]});
  assert.deepEqual(shared('abcd', 'abxcd'), {score: 14.5, at: [0, 1, 2, 3]});
  assert.deepEqual(shared('ab', 'ba').at.length, 1);
  assert.deepEqual(shared('ab', 'cd'), {score: 0, at: []});
  const rare = rarityIn([['a', 'b', 'a'], ['a'], ['c'], ['c']]);
  assert.ok(rare('b') > rare('a'));
});

test('a word is compared by the dictionary form proposed for it', () => {
  const files = inputs({
    step: [['Heb.10:17', 'Jer.31:34', WORDING]],
    a: {'Matt.1.1': [1], 'Heb.10.17': [2, 3, 4]},
    b: {'Jer.31.34': [2, 3, 4]},
  });
  const change = (name: string, from: string, to: string) => {
    const before = new TextDecoder().decode(files.get(name));
    assert.ok(before.includes(from));
    files.set(name, encode(before.replaceAll(from, to)));
  };
  change('tagnt-act-rev.txt', word(3), 'μιμνήσκω');
  change('lex_utf8.tf', word(3), 'μνάομαι');
  const [{records}] = adapter.map(adapter.read(files));
  assert.deepEqual((records[0].record as Rec).ev, [
    ['Heb.10.17', 'Jer.31.34', `${word(2)} μιμνήσκω ${word(4)}`],
  ]);
});

test('verses that follow each other are one quotation, whichever list has which part', () => {
  const records = found({
    step: [['Heb.10:37-38', 'Hab.2:3-4', WORDING]],
    plant: [
      ['Hebrews 10:37', 'Habakkuk 2:3'],
      ['Hebrews 10:38', 'Habakkuk 2:4', 'bible-researcher.com'],
    ],
    a: {'Matt.1.1': [1], 'Heb.10.37': [2, 3, 4], 'Heb.10.38': [5, 6, 7]},
    b: {'Hab.2.3': [2, 3, 4], 'Hab.2.4': [5, 6, 7]},
  });
  assert.deepEqual(records, [
    {
      id: 'Heb.10.37-Heb.10.38~Hab.2.3-Hab.2.4',
      a: {s: 'Heb.10.37-Heb.10.38', n: ['Heb.10.37', 'Heb.10.38']},
      b: {s: 'Hab.2.3-Hab.2.4', n: ['Hab.2.3', 'Hab.2.4']},
      t: 'quotation',
      ev: [
        ['Heb.10.37', 'Hab.2.3', text(2, 3, 4)],
        ['Heb.10.38', 'Hab.2.4', text(5, 6, 7)],
      ],
      by: 'CSS',
    },
  ]);
  assert.ok(!JSON.stringify(records).includes(WORDING));
});

test('a wrong number is corrected from the verse beside it, in the numbering of the reader', () => {
  const records = found(
    {
      plant: [['Romans 10:13', 'Joel 2:31']],
      a: {'Matt.1.1': [1], 'Rom.10.13': [2, 3, 4]},
      b: {'Joel.3.4': [8], 'Joel.3.5': [2, 3, 4]},
    },
    [
      {n: 'Joel.3.4', r: 'Joel.2.31', by: 'X'},
      {n: 'Joel.3.5', r: 'Joel.2.32', by: 'X'},
    ],
  );
  assert.deepEqual(brief(records), [
    [
      'quotation',
      'Rom.10.13~Joel.2.32',
      [['Rom.10.13', 'Joel.2.32', text(2, 3, 4)]],
    ],
  ]);
});

test('a pair that a list names verse for verse stays beside a better one; names alone are no wording', () => {
  const records = found({
    plant: [
      // Verse 28 is nearer to 10:22, and 27 to Hosea.
      ['Romans 9:27', 'Hosea 1:10'],
      ['Romans 9:27', 'Isaiah 10:22'],
      ['Romans 9:28', 'Isaiah 10:22'],
      // The wording stands beside the listed verse, which may be right too.
      ['Hebrews 12:26', 'Haggai 2:5'],
      ['Acts 13:20', '1 Samuel 3:20'],
    ],
    a: {
      'Matt.1.1': [1],
      'Rom.9.27': [2, 3, 4, 5, 6, 7],
      'Rom.9.28': [5, 6, 8, 9],
      'Heb.12.26': [11, 12, 13],
      'Acts.13.20': ['N:21', 'N:22', 'N:23'],
    },
    b: {
      'Hos.1.10': [2, 3, 4, 5],
      'Isa.10.22': [5, 6, 8, 9],
      'Hag.2.6': [11, 12, 13],
      '1Sam.3.20': [21, 22, 23],
    },
  });
  assert.deepEqual(
    brief(records).map(([t, id]) => [t, id]),
    [
      ['quotation', 'Rom.9.27~Hos.1.10'],
      ['quotation', 'Rom.9.27-Rom.9.28~Isa.10.22'],
      ['quotation', 'Heb.12.26~Hag.2.6'],
      ['lead', 'Heb.12.26~Hag.2.5'],
      ['lead', 'Acts.13.20~1Sam.3.20'],
    ],
  );
});

test('a pair without shared wording is a lead with its less common content words, or a known quotation', () => {
  const records = found({
    step: [
      // Matthew 2:15 is a quotation from the Hebrew; a chapter is not searched.
      ['Matt.2:15', 'Hos.11:1', WORDING],
      ['Matt.2:23', 'Isa.11:1; Judg.13:5', WORDING],
      ['Matt.2:23', 'Isa.53:1-54:17', WORDING],
      ['John.17:12', 'Ps.41:10', WORDING],
    ],
    a: {
      'Matt.2.15': [2],
      // A preposition and a word only in later editions are not named.
      'Matt.2.23': [9, 3, 'P:4', 'K:5'],
      'John.17.12': [6],
    },
    b: {
      'Hos.11.1': [2],
      'Isa.11.1': [3, 8, 4, 5],
      'Isa.53.1': [9, 3],
      'Ps.41.9': [6],
    },
  });
  assert.deepEqual(brief(records), [
    ['quotation', 'Matt.2.15~Hos.11.1', [['Matt.2.15', 'Hos.11.1', text(2)]]],
    ['lead', 'Matt.2.23~Isa.11.1', [['Matt.2.23', 'Isa.11.1', text(3)]]],
    ['lead', 'Matt.2.23~Judg.13.5', undefined],
    ['lead', 'Matt.2.23~Isa.53.1-Isa.54.17', undefined],
    // The Hebrew number of the list has its reader verse.
    ['lead', 'John.17.12~Ps.41.9', [['John.17.12', 'Ps.41.9', text(6)]]],
  ]);
});

test('a lead that another pair has more exactly, a wrong pair and a weaker match are left out', () => {
  const records = found({
    step: [
      ['Acts.7:2-21', 'Gen.12:1; Gen.12:7', WORDING],
      ['Acts.7:3', 'Gen.12:1', WORDING],
      ['Acts.7:5', 'Gen.12:7', WORDING],
    ],
    plant: [
      ['1 Peter 2:6', 'Isaiah 8:14'],
      ['1 Peter 2:6', 'Isaiah 28:16'],
      ['Romans 3:10-18', 'Psalm 14:1-3'],
      ['Acts 2:17-18', 'Joel 2:28-29'],
    ],
    a: {
      'Matt.1.1': [1],
      'Acts.7.3': [2, 3, 4],
      'Acts.7.5': [9],
      '1Pet.2.6': [11, 12, 13],
      'Rom.3.12': [21, 22, 23],
      'Rom.3.13': [24, 25, 26],
      'Acts.2.17': [31, 32, 33, 34],
      'Acts.2.18': [35, 36, 37, 33, 34],
    },
    b: {
      'Gen.12.1': [2, 3, 4],
      'Isa.8.14': [11, 12, 13],
      'Isa.28.16': [11, 12, 13],
      'Ps.14.3': [21, 22, 23, 24, 25, 26],
      'Joel.2.28': [31, 32, 33, 34],
      'Joel.2.29': [35, 36, 37, 33, 34],
    },
  });
  assert.deepEqual(
    brief(records).map(([t, id, ev]) => [t, id, (ev as string[][])?.length]),
    [
      ['quotation', 'Acts.2.17-Acts.2.18~Joel.2.28-Joel.2.29', 2],
      ['quotation', 'Acts.7.3~Gen.12.1', 1],
      ['lead', 'Acts.7.5~Gen.12.7', undefined],
      ['quotation', '1Pet.2.6~Isa.28.16', 1],
      // Not with verse 13, which the Greek psalm has from Romans; 10 and 11 are known.
      ['quotation', 'Rom.3.10-Rom.3.12~Ps.14.1-Ps.14.3', 3],
    ],
  );
});

test('the pairs read back from storage agree, and a changed word is found', () => {
  const elements = adapter.read(
    inputs({
      step: [['Heb.10:37', 'Hab.2:3', WORDING]],
      a: {'Matt.1.1': [1], 'Heb.10.37': [2, 3, 4]},
      b: {'Hab.2.3': [2, 3, 4]},
    }),
  );
  const stored = new Map(
    adapter
      .map(elements)
      .map(({key, records}): [string, Rec[]] => [
        key,
        readRecords(serializeObject(records)).map(({record}) => record),
      ]),
  );
  assert.deepEqual(adapter.check(elements, stored), []);
  const [record] = [...stored.values()][0];
  record.t = 'lead';
  assert.match(adapter.check(elements, stored)[0].detail!, /^t: /);
});

test('an input that is missing is refused', () => {
  const files = inputs({a: {'Matt.1.1': [1], 'Acts.1.1': [2]}, b: {}});
  files.delete('tagnt-act-rev.txt');
  assert.throws(
    () => adapter.read(files),
    (error: OpError) => error.code === 'input',
  );
});
