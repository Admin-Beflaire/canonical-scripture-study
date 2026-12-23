import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  READER_BOOKS,
  addressFor,
  compareLabels,
  isCoherent,
  nextSourceNo,
  parseIdentifier,
  parseLabel,
  preparedDigest,
  readRecords,
  resolveNative,
  serializeObject,
  serializeRecord,
  textKey,
  validateManifest,
  verifyAddress,
  wordPosition,
  type MapLine,
  type SourceManifest,
  type VerseList,
} from '../src/data/index.ts';
import {
  INPUT,
  derive,
  render,
  toList,
  verifyCoverage,
  verifyGate,
  verifyInput,
} from '../scripts/nrsva.mjs';

const bytes = (text: string) => new TextEncoder().encode(text);

test('labels follow the grammar and compare by numeric prefix, then suffix', () => {
  assert.deepEqual(parseLabel('Ps.51.0'), {
    book: 'Ps',
    chapter: '51',
    verse: '0',
  });
  assert.equal(parseLabel('EsthGr.A').verse, undefined);
  assert.throws(() => parseLabel('Gen.1.1.1'));
  assert.throws(() => parseLabel('Genesis.1.1'));
  const order = ['Dan.3.24', 'Dan.3.24a', 'Dan.3.25', 'Dan.3.100'];
  assert.deepEqual([...order].reverse().sort(compareLabels), order);
  assert.ok(compareLabels('Gen.50.1', 'Exod.1.1') < 0);
  assert.equal(wordPosition('Gen.1.1', 3), 'Gen.1.1.3');
  assert.throws(() => wordPosition('Gen.1', 2));
  assert.deepEqual(parseIdentifier('bdb:a.ab.ac'), {
    ns: 'bdb',
    value: 'a.ab.ac',
  });
  for (const bad of [
    'strong',
    'strong:',
    'Strong:H1',
    'unknown:x',
    'strong:H 1',
  ])
    assert.throws(() => parseIdentifier(bad), Error);
});

const verse = {
  r: 'Mark.1.1',
  w: [
    {t: 'Ἀρχὴ', lem: 'ἀρχή', l: ['strong:G0746'], m: 'morph-grk:N-NSF'},
    {
      edn: 'L',
      e: [{by: 'CSS-AI', x: 1}],
      rc: 1,
      a: [{by: 'STEP', m: 'morph-grk:N-GSM', l: ['strong:G5207'], lem: 'υἱός'}],
      v: [
        {
          n: [{by: 'STEP', b: 'Variant.', t: 'ed'}],
          m: 'morph-grk:N-GSM',
          l: ['strong:G5207'],
          lem: 'υἱός',
          t: 'υἱοῦ',
          w: ['B'],
        },
      ],
      w: ['A', 'B'],
      g: 'of the son',
      m: 'morph-grk:N-GSM',
      l: ['strong:G5207'],
      lem: 'υἱός',
      t: 'υἱοῦ',
    },
  ],
  sup: [0, 1],
  wr: [{r: 'LXX:Mark.1.1', w: 'L'}],
  e: [{by: 'CSS-AI'}],
  n: [
    {by: 'STEP', t: 'src', b: 'Absent in some witnesses.', at: 1, w: ['A']},
    {by: 'CSS-AI', t: 'cor', b: 'Corrected.', c: 'c-0001', x: 'old', f: 'new'},
  ],
};

test('a record is one compact line in the specified field order, wording unchanged', () => {
  assert.equal(
    serializeRecord('verse', verse),
    '{"r":"Mark.1.1","w":[{"t":"Ἀρχὴ","lem":"ἀρχή","l":["strong:G0746"],"m":"morph-grk:N-NSF"},' +
      '{"t":"υἱοῦ","lem":"υἱός","l":["strong:G5207"],"m":"morph-grk:N-GSM","g":"of the son","w":["A","B"],' +
      '"v":[{"w":["B"],"t":"υἱοῦ","lem":"υἱός","l":["strong:G5207"],"m":"morph-grk:N-GSM","n":[{"t":"ed","b":"Variant.","by":"STEP"}]}],' +
      '"a":[{"lem":"υἱός","l":["strong:G5207"],"m":"morph-grk:N-GSM","by":"STEP"}],"rc":1,"e":[{"by":"CSS-AI","x":1}],"edn":"L"}],' +
      '"sup":[0,1],"wr":[{"w":"L","r":"LXX:Mark.1.1"}],"n":[{"t":"src","b":"Absent in some witnesses.","at":1,"w":["A"],"by":"STEP"},{"t":"cor","b":"Corrected.","f":"new","x":"old","c":"c-0001","by":"CSS-AI"}],"e":[{"by":"CSS-AI"}]}\n',
  );
  const decomposed = 'é';
  assert.ok(
    serializeRecord('heading', {r: 'Gen.1.1', k: 'h', b: decomposed}).includes(
      decomposed,
    ),
  );
  assert.throws(() => serializeRecord('verse', {r: 'Gen.1.1', sup: null}));
  assert.throws(() => serializeRecord('heading', {r: 'Gen.1.1', b: 'x'}));
  assert.throws(() => serializeRecord('trailing', {r: 'Gen.1.1', k: 'h'}));
  assert.throws(() => serializeRecord('verse', {w: []}));
  assert.throws(() => serializeRecord('verse', {r: 'Gen.1.1', k: 'h'}));
  assert.throws(() => serializeRecord('verse', {r: 'Gen.1.1', k: 't'}));
  assert.throws(() => serializeRecord('article', {b: 'x'}));
  assert.throws(() => serializeRecord('relation', {id: 'x', a: {s: 'a'}}));
});

const object = serializeObject([
  {form: 'heading', record: {r: 'Ps.51.1', k: 'h', b: 'Title'}},
  {form: 'heading', record: {r: 'Ps.51.1', k: 'h', b: 'Subheading', lvl: 2}},
  {form: 'verse', record: {r: 'Ps.51.1', w: [{t: 'a'}]}},
  {form: 'trailing', record: {r: 'Ps.51.1', k: 't', b: 'Colophon'}},
  {form: 'verse', record: {r: 'Ps.51.2', w: [{t: 'ב'}]}},
]);

test('addresses cover the records the index names, from the final bytes', () => {
  const lines = readRecords(object);
  const [, , , colophon, last] = lines;
  assert.deepEqual(addressFor(object, 'heading', 'Ps.51.1'), [
    0,
    lines[1].offset + lines[1].length,
  ]);
  assert.deepEqual(addressFor(object, 'verse', 'Ps.51.1'), [
    lines[2].offset,
    colophon.offset + colophon.length - lines[2].offset,
  ]);
  verifyAddress(object, [last.offset, last.length], 'verse', 'Ps.51.2');
  assert.throws(() =>
    verifyAddress(
      object,
      [last.offset + 1, last.length - 1],
      'verse',
      'Ps.51.2',
    ),
  );
  assert.throws(() =>
    verifyAddress(
      object,
      [lines[2].offset, lines[2].length],
      'verse',
      'Ps.51.1',
    ),
  );
  const foreign = serializeObject([
    {form: 'verse', record: {r: 'Ps.51.1', w: [{t: 'a'}]}},
    {form: 'trailing', record: {r: 'Ps.51.2', k: 't', b: 'Colophon'}},
  ]);
  assert.throws(() => addressFor(foreign, 'verse', 'Ps.51.1'));
  assert.throws(() => readRecords(bytes('{"r":"a"}')));
  assert.throws(() => readRecords(bytes('{"r":"a"}\n\n')));
  const article = serializeObject([
    {form: 'article', record: {id: 'strong:H1', k: ['x'], b: 'Body'}},
  ]);
  assert.deepEqual(addressFor(article, 'record', 'strong:H1'), [
    0,
    article.length,
  ]);
});

test('keys are portable and validated', () => {
  assert.equal(textKey('heb-ot', 'Gen.1'), 'text/heb-ot/Gen.1.ndjson');
  assert.throws(() => textKey('heb-ot', 'Gen.1.1'));
  assert.throws(() => textKey('Heb', 'Gen.1'));
});

const input = {
  key: 'work/sources/s/inputs/a',
  origin: 'https://x',
  retrieved: '2026-12-14T09:01:12Z',
  sha256: 'a'.repeat(64),
  bytes: 3,
};
const manifest: SourceManifest = {
  format: 1,
  id: 'heb-ot',
  no: 3,
  kind: 'text',
  identity: {scheme: 'heb-mt'},
  rights: {},
  cite: {},
  schemes: ['heb-mt'],
  spec: 's@1',
  valuable: true,
  valuable_reason: 'supplied',
  inputs: [input],
  basis: [input],
  accepted: {
    date: '2026-12-15',
    by: 'c',
    spec: 's@1',
    basis: [input],
    prepared: 'd'.repeat(64),
  },
};

/** An inconsistent manifest, which the type system alone would already refuse. */
const check = (value: object) => validateManifest(value as SourceManifest);

test('manifest checks identity, numbering and the accepted set', async () => {
  validateManifest(manifest);
  assert.throws(() => check({...manifest, no: 0}));
  assert.throws(() => check({...manifest, inputs: [{...input, sha256: 'x'}]}));
  assert.throws(() =>
    check({
      ...manifest,
      accepted: {...manifest.accepted!, prepared: null},
    }),
  );
  assert.throws(() =>
    check({
      ...manifest,
      valuable: false,
      valuable_reason: null,
    }),
  );
  const aid = {...manifest, kind: 'aid' as const, identity: {}};
  assert.throws(() => check(aid));
  assert.throws(() => check({...aid, refscheme: true}));
  assert.throws(() => check({...aid, refscheme: ' '}));
  validateManifest({...aid, refscheme: 'nrsva'});
  assert.equal(nextSourceNo([{no: 3}, {no: 7}]), 8);
  const prepared = [{key: 'text/heb-ot/Gen.1.ndjson', md5: 'b'.repeat(32)}];
  const accepted = {
    ...manifest.accepted!,
    prepared: await preparedDigest(prepared),
  };
  const sound = {...manifest, accepted};
  const present = new Map([[input.key, input.sha256]]);
  assert.ok(await isCoherent(sound, present, prepared));
  assert.ok(
    !(await isCoherent(sound, present, [
      {...prepared[0], md5: 'c'.repeat(32)},
    ])),
  );
  assert.ok(!(await isCoherent(sound, new Map(), prepared)));
});

const list: VerseList = {
  Gen: [
    ['1', ['1', '2', '3']],
    ['2', ['1', '2', '3']],
  ],
  Exod: [['1', ['1', '2']]],
};

test('map resolution keeps reordered, split, discontinuous and unmapped verses', () => {
  const lines: MapLine[] = [
    {n: 'Gen.1.2', r: 'Gen.1.3'},
    {n: 'Gen.1.3', r: 'Gen.1.2'},
    {n: 'Gen.2.1', i: 1, nw: [0, 2], r: 'Gen.2.1'},
    {n: 'Gen.2.1', i: 2, nw: [2, 5], r: 'Exod.1.2'},
    {n: 'Gen.2.2', r: null},
  ];
  const resolved = resolveNative(lines, list, 'Gen.1', 'Gen.2');
  assert.deepEqual(
    resolved.map(v => v.native),
    ['Gen.1.1', 'Gen.1.2', 'Gen.1.3', 'Gen.2.1', 'Gen.2.2', 'Gen.2.3'],
  );
  assert.deepEqual(
    resolved[3].lines.map(l => l.r),
    ['Gen.2.1', 'Exod.1.2'],
  );
  assert.deepEqual(resolved[4].lines, [
    {i: undefined, nw: undefined, r: null, by: undefined},
  ]);
  // Unclaimed NRSVA labels (Gen.1.1, Gen.2.3) correspond to themselves by default.
  assert.deepEqual(resolved[0].lines, [{r: 'Gen.1.1'}]);
  assert.deepEqual(resolved[5].lines, [{r: 'Gen.2.3'}]);
  // Exod.1.2 is claimed by another chapter, so its native chapter yields only Exod.1.1.
  assert.deepEqual(
    resolveNative(lines, list, 'Exod.1').map(v => v.native),
    ['Exod.1.1'],
  );
  assert.deepEqual(resolveNative(lines, list, 'Lev.1'), []);
});

const esg = (chapter: number, from: number, to: number) =>
  Array.from({length: to - from + 1}, (_, i) => `Esg.${chapter}:${from + i}`);
const standardTable = [
  'Verses in a Standard Bible (NRSV)',
  'NRSV,"Paratext ""Original"""',
  'Psalms,:',
  'Psa.51:0',
  'Psa.51:1',
  'Bar.6:1',
  ...[
    [10, 13],
    [11, 12],
    [12, 6],
    [13, 18],
    [14, 19],
    [15, 16],
    [16, 24],
  ].flatMap(([chapter, last]) => esg(chapter, 1, last)),
  'Ps2.1:1',
]
  .map(line => `${line},x`)
  .join('\n');

test('the NRSVA derivation applies its rules and the gate stops on any difference', () => {
  const derived = derive(standardTable);
  assert.deepEqual(derived.problems, []);
  assert.deepEqual(toList(derived, ['Ps', 'EpJer', 'EsthGr', 'AddPs']), {
    Ps: [['51', ['0', '1']]],
    EpJer: [['1', ['1']]],
    EsthGr: [
      ...Object.entries({A: 17, B: 7, C: 30, D: 16, E: 24, F: 11}).map(
        ([letter, last]) => [
          letter,
          Array.from({length: last}, (_, i) => String(i + 1)),
        ],
      ),
      ['10', ['1', '2', '3']],
    ],
    AddPs: [['1', ['1']]],
  });
  const list = toList(derived, ['Ps']);
  assert.deepEqual(verifyCoverage(list, list), {missing: [], extra: []});
  assert.deepEqual(verifyCoverage(list, {Ps: [['51', ['1', '2']]]}), {
    missing: ['Ps.51.2'],
    extra: ['Ps.51.0'],
  });
  const bad = derive('NRSV,x\nPsa.1:1,x\nPsa.1:1,x\nXyz.1:1,x\nEsg.11:2,x');
  assert.deepEqual(
    bad.problems.filter(problem => !problem.startsWith('Esg.')),
    ['duplicate Psa.1:1', 'unconvertible Xyz.1:1'],
  );
  assert.ok(bad.problems.includes('Esg.12:1 missing from addition A'));
  assert.throws(
    () => derive('NRSV,x\nGenesis,:\n,\nGen.1:1,x\nGen.1:x,x'),
    /row 5: Gen\.1:x/,
  );
  assert.throws(() => derive('NRSV,x\nGen.1:x,:'), /row 2: Gen\.1:x/);
  assert.throws(() => derive('NRSV,x\n,Gen.1:1'), /row 2: /);
  assert.equal(render(list), render(toList(derive(standardTable), ['Ps'])));
  assert.throws(() => verifyInput(bytes('other')));
  assert.equal(INPUT.sha256.length, 64);
});

test('the committed NRSVA verse list passes the coverage gate against the basis and reconciliation table', () => {
  const read = (path: string) =>
    JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const list = read('../src/data/nrsva.json');
  assert.deepEqual(
    verifyGate(
      list.books,
      read('../../../schemas/reader-references/nrsva-1.json'),
      read('../../../schemas/reader-references/nrsva-reconciliation-1.json'),
    ),
    {missing: [], extra: [], unused: []},
  );
  assert.equal(list.input.sha256, INPUT.sha256);
  assert.deepEqual(Object.keys(list.books), [...READER_BOOKS]);
});
