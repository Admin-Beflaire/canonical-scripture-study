/** The Rahlfs module on synthetic Text-Fabric features, and its committed enrichment files. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {MapLine} from '@css/contracts/src/data/index.ts';
import {MODULES} from '../src/modules.ts';
import {loadLicences} from '../src/common/licences.ts';
import {NRSVA} from '../src/common/nrsva.ts';
import type {Rec} from '../src/context.ts';
import {readFeature} from '../src/readers/text-fabric.ts';
import {ADMISSION, instance} from './harness.ts';

const module = MODULES.get('rahlfs')!;
const encode = (text: string) => new TextEncoder().encode(text);
const ndjson = (lines: readonly object[]) =>
  lines.map(line => JSON.stringify(line) + '\n').join('');
const committed = (name: string) =>
  readFileSync(new URL(`../sources/rahlfs/${name}`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));

type Row = [
  book: string,
  chapter: number,
  verse: number,
  word: string,
  extra?: {
    strongs?: string;
    morphology?: string;
    subverse?: string;
    lemma?: string;
  },
];
const ROWS: Row[] = [
  ['2Sam', 11, 1, 'αα', {strongs: 'G746', morphology: 'N.DSF'}],
  ['2Sam', 11, 2, 'ββ', {morphology: 'C+RD.GSM'}],
  ['2Sam', 11, 2, 'γγ', {subverse: 'k'}],
  ['Judg', 1, 1, 'δδ'],
  ['Judg', 1, 2, 'εε'],
  ['Judg', 1, 1, 'ζζ'],
  ['Judg', 1, 2, 'ηη'],
  ['Od', 1, 0, 'θθ'],
  ['Jer', 10, 4, 'ιι'],
  ['Jer', 10, 9, 'κκ'],
  ['Jer', 10, 5, 'λλ'],
  ['Dan', 3, 24, 'μμ'],
  ['DanTh', 3, 24, 'νν'],
];
const LINES: MapLine[] = [
  {n: 'Judg.1.1', r: 'Judg.1.1', by: 'TVTMS'},
  {n: 'Judg.1B.1', r: 'Judg.1.1', by: 'Rahlfs'},
  {n: 'Judg.1.2', r: 'Judg.1.2', by: 'TVTMS'},
  {n: 'Judg.1B.2', r: 'Judg.1.2', by: 'Rahlfs'},
  {n: 'Odes.1.0', r: null, by: 'TVTMS'},
  {n: 'Dan.3.24', r: 'PrAzar.1.1', by: 'TVTMS'},
  {n: 'Dan.3Th.24', r: 'PrAzar.1.1', by: 'Rahlfs'},
];

const feature = (values: readonly string[]) =>
  `@node\r\n@name=test\r\n\r\n${values.join('\r\n')}\r\n`;

/** The declared inputs with synthetic content, by name. */
function inputs(rows = ROWS, overrides: Record<string, string> = {}) {
  const column = (pick: (row: Row) => string) => feature(rows.map(pick));
  const files: Record<string, string> = {
    'book.tf': column(row => row[0]),
    'chapter.tf': column(row => String(row[1])),
    'verse.tf': column(row => String(row[2])),
    'word.tf': column(row => row[3]),
    'lex_utf8.tf': column(row => row[4]?.lemma ?? row[3]),
    'subverse.tf': column(row => row[4]?.subverse ?? ''),
    'morphology.tf': column(row => row[4]?.morphology ?? 'C'),
    'strongs.tf': column(row => row[4]?.strongs ?? ''),
    'kaige.ndjson': ndjson([
      {from: '2Sam.11.1', to: '2Sam.11.1', status: 'boundary', basis: 'Y'},
      {from: '2Sam.11.2', to: '2Sam.11.2', status: 'operative', basis: 'X'},
    ]),
    'lagarde.ndjson': ndjson([{r: '2Sam.11.2', b: 'Lagarde: ξξ'}]),
    'correspondences.ndjson': ndjson(LINES),
    ...overrides,
  };
  return new Map(
    Object.entries(files).map(([name, text]) => [name, encode(text)]),
  );
}

const verses = (rows?: Row[], overrides?: Record<string, string>) =>
  new Map(
    module.adapter
      .map(module.adapter.read(inputs(rows, overrides)))
      .flatMap(object => object.records)
      .map(({record}) => [String(record.r), record]),
  );

test('a node feature reads implicit nodes, single nodes and ranges, and refuses other lines', () => {
  assert.deepEqual(
    readFeature('x.tf', encode(feature(['a', '3\tb', 'c', '6-7\td']))).slice(1),
    ['a', '', 'b', 'c', '', 'd', 'd'],
  );
  for (const line of ['x\ty', '1\tb\tc', '1\tb', 'a\\tb'])
    assert.throws(() => readFeature('x.tf', encode(feature(['a', line]))));
  assert.throws(() => readFeature('x.tf', encode('@edge\n\na\n')));
});

test('words keep their supplied values; second texts, order and added notes stay distinct', () => {
  const all = verses();
  assert.deepEqual(all.get('2Sam.11.1'), {
    r: '2Sam.11.1',
    w: [{t: 'αα', lem: 'αα', l: ['strong:G0746'], m: 'morph-grk:N-DSF'}],
    n: [{t: 'ed', b: 'Kaige, boundary range (Y)', by: 'CSS-kaige'}],
  });
  assert.deepEqual(all.get('2Sam.11.2'), {
    r: '2Sam.11.2',
    w: [
      {t: 'ββ', lem: 'ββ', m: 'morph-grk:C+RD-GSM'},
      {t: 'γγ', lem: 'γγ', m: 'morph-grk:C', sub: 'k'},
    ],
    n: [
      {
        t: 'ed',
        b: 'Kaige, operative range (X). For the older Greek, use the alternative text where there is one.',
        by: 'CSS-kaige',
      },
      {t: 'ed', b: 'Lagarde: ξξ', by: 'CSS-Lagarde'},
    ],
  });
  assert.equal(all.get('Judg.1.1')!.text, 'A text');
  assert.equal(all.get('Judg.1B.1')!.text, 'B text');
  // The supplied text has the B text of Judges first.
  assert.equal((all.get('Judg.1B.1')!.w as Rec[])[0].t, 'δδ');
  assert.equal((all.get('Judg.1.1')!.w as Rec[])[0].t, 'ζζ');
  assert.equal(all.get('Dan.3Th.24')!.text, 'Theodotion');
  assert.deepEqual(
    [...all.keys()].filter(label => label.startsWith('Jer')),
    ['Jer.10.4', 'Jer.10.5', 'Jer.10.9'],
  );
  assert.equal(all.get('Jer.10.5')!.after, 'Jer.10.9');
  assert.equal(all.get('Jer.10.9')!.after, 'Jer.10.4');
  assert.equal(all.get('Jer.10.4')!.after, undefined);
});

test('a word taken for another one keeps its values and gets the right ones as notes', () => {
  const read = (
    verse: [string, number, number],
    form: string,
    extra: Row[4],
  ) => {
    const [record] = verses(
      [
        [...verse, 'αα'],
        [...verse, form, extra],
      ],
      {
        'kaige.ndjson': '',
        'lagarde.ndjson': '',
        'correspondences.ndjson': '',
      },
    ).values();
    return {
      word: (record.w as Rec[])[1],
      proposed: Object.fromEntries(
        ((record.n ?? []) as Rec[]).map(({t, at, f, x, by}) => {
          assert.deepEqual([t, at, by], ['cor', 1, 'CSS']);
          return [f, x];
        }),
      ),
    };
  };
  const proposed = (...given: Parameters<typeof read>) =>
    read(...given).proposed;
  const bind = {lemma: 'δέω', strongs: 'G1210', morphology: 'V.API3S'};
  assert.deepEqual(read(['1Kgs', 13, 6], 'ἐδεήθη', bind), {
    word: {
      t: 'ἐδεήθη',
      lem: 'δέω',
      l: ['strong:G1210'],
      m: 'morph-grk:V-API3S',
    },
    proposed: {lem: 'δέομαι', l: ['strong:G1189']},
  });
  assert.deepEqual(proposed(['2Sam', 3, 34], 'ἐδέθη', bind), {});
  // A form that both words have is told by its verse, and its parsing with it.
  const wheat = {lemma: 'πυρός', morphology: 'N.NSM'};
  assert.deepEqual(proposed(['Exod', 9, 32], 'πυρὸς', wheat), {});
  assert.deepEqual(proposed(['Ps', 65, 12], 'πυρὸς', wheat), {
    lem: 'πῦρ',
    l: ['strong:G4442'],
    m: 'morph-grk:N-GSN',
  });
  const buried = {lemma: 'θάπτω', strongs: 'G2290', morphology: 'V.API3S'};
  assert.deepEqual(proposed(['2Sam', 17, 23], 'πάρεξ', buried), {t: 'ἐτάφη'});
  assert.deepEqual(proposed(['2Sam', 3, 32], 'ἔθαψαν', buried), {});
  // Only the number, and no number.
  assert.deepEqual(
    proposed(['Exod', 17, 14], 'κατάγραψον', {
      lemma: 'καταγράφω',
      strongs: 'G2608',
    }),
    {l: ['strong:G6047']},
  );
  assert.deepEqual(
    proposed(['1Mac', 1, 18], 'Πτολεμαῖος', {
      lemma: 'Πτολεμαΐς',
      strongs: 'G4424',
    }),
    {lem: 'Πτολεμαῖος', l: []},
  );
});

test('a name gets the number of its bearer and not of a namesake', () => {
  const number = (book: string, chapter: number, verse: number, name: string) =>
    [
      ...verses([[book, chapter, verse, name, {lemma: name}]], {
        'kaige.ndjson': '',
        'lagarde.ndjson': '',
        'correspondences.ndjson': '',
      }).values(),
    ].flatMap(({n}) => ((n ?? []) as Rec[]).flatMap(({x}) => x));
  assert.deepEqual(number('Gen', 11, 29, 'Σαρα'), ['strong:G4564']);
  assert.deepEqual(number('Gen', 46, 17, 'Σαρα'), []);
  assert.deepEqual(number('Jer', 1, 2, 'Ιωσια'), ['strong:G2502']);
  assert.deepEqual(number('1Chr', 4, 34, 'Ιωσια'), []);
  assert.deepEqual(number('1Kgs', 17, 1, 'Ηλιου'), ['strong:G2243']);
  assert.deepEqual(number('1Sam', 1, 1, 'Ηλιου'), []);
  assert.deepEqual(number('1Kgs', 1, 10, 'Σαλωμών'), ['strong:G4672']);
  assert.deepEqual(number('1Chr', 2, 51, 'Σαλωμών'), []);
});

test('the words of Romans in Psalm 13:3 have a note', () => {
  const all = verses([...ROWS, ['Ps', 13, 3, 'αα'], ['Ps', 13, 4, 'ββ']]);
  const [note] = all.get('Ps.13.3')!.n as Rec[];
  assert.equal(note.by, 'CSS');
  assert.match(String(note.b), /Romans 3:13–18/);
  assert.ok(!('n' in all.get('Ps.13.4')!));
});

test('a returning verse, an unknown code or a misplaced addition is refused', () => {
  assert.throws(() => verses([...ROWS, ['2Sam', 11, 1, 'αα']]));
  assert.throws(() => verses([...ROWS, ['Gen', 1, 1, 'αα', {strongs: 'H1'}]]));
  for (const [name, line] of [
    [
      'kaige.ndjson',
      {from: 'Gen.1.1', to: 'Gen.1.1', status: 'operative', basis: 'X'},
    ],
    ['lagarde.ndjson', {r: 'Judg.1.1', b: 'x'}],
    ['correspondences.ndjson', {n: 'Gen.1.1', r: null}],
    [
      'correspondences.ndjson',
      {n: '2Sam.11.2', i: 1, nw: [0, 1], r: '2Sam.11.2'},
    ],
  ] as [string, object][])
    assert.throws(() => verses(ROWS, {[name]: ndjson([line])}));
});

test('the source is prepared, checked and indexed with its map; a changed word or note fails the check', async () => {
  const t = instance();
  t.ctx.licences = loadLicences(
    new URL('../../collection/licences/', import.meta.url),
  );
  const files = inputs();
  for (const {name, url} of module.source.inputs)
    t.web.routes.set(url!, () => new Response(files.get(name)!.slice()));
  await t.step('register', 'rahlfs', {admission: ADMISSION});
  await t.step('acquire', 'rahlfs');
  await t.step('scheme', undefined, {
    scheme: 'lxx',
    name: 'Septuagint (Rahlfs)',
    basis: 'test',
    tok: 'rahlfs-centerblc',
    from: 'rahlfs',
  });
  await t.step('prepare', 'rahlfs');
  await t.step('check', 'rahlfs');
  await t.step('index', 'rahlfs');
  assert.ok(t.present('rahlfs'));
  const key = 'text/rahlfs/2Sam.11.ndjson';
  const good = new TextDecoder().decode(t.evidence.objects.get(key)!);
  for (const [from, to] of [
    ['"t":"γγ"', '"t":"γδ"'],
    ['Lagarde: ξξ', 'Lagarde: ξ'],
    ['boundary range', 'operative range'],
  ]) {
    assert.ok(good.includes(from));
    t.evidence.objects.set(key, encode(good.replace(from, to)));
    await assert.rejects(t.step('check', 'rahlfs', {force: true}));
  }
});

test('the committed map gives every reader verse its complete contributions within the NRSVA list', () => {
  const readers = new Set(
    Object.entries(NRSVA).flatMap(([book, chapters]) =>
      chapters.flatMap(([c, list]) => list.map(v => `${book}.${c}.${v}`)),
    ),
  );
  const lines = committed('correspondences.ndjson') as MapLine[];
  assert.equal(
    new Set(lines.map(({n, i}) => `${n}#${i ?? 0}`)).size,
    lines.length,
  );
  assert.deepEqual(
    lines.filter(({r}) => r !== null && !readers.has(r)),
    [],
  );
  const given = new Set(lines.map(({r}) => r));
  assert.deepEqual(
    [...readers].filter(r => /^EsthGr\.[A-F]\./.test(r) && !given.has(r)),
    [],
  );
});

test('the committed Lagarde notes are one per verse', () => {
  const notes = committed('lagarde.ndjson') as {r: string; b: string}[];
  assert.equal(notes.length, 1284);
  assert.equal(new Set(notes.map(({r}) => r)).size, 1284);
  assert.ok(notes.every(({b}) => b.startsWith('Lagarde')));
});
