import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addressFor,
  compareLabels,
  isCoherent,
  nextSourceNo,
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
});

const verse = {
  r: 'Mark.1.1',
  w: [
    {t: 'Ἀρχὴ', lem: 'ἀρχή', l: ['strong:G0746'], m: 'morph-grk:N-NSF'},
    {edn: 'L', m: 'morph-grk:N-GSM', t: 'υἱοῦ', w: ['A', 'B'], g: undefined},
  ],
  n: [{by: 'STEP', t: 'src', b: 'Absent in some witnesses.', at: 1}],
};

test('a record is one compact line in the specified field order, wording unchanged', () => {
  assert.equal(
    serializeRecord('verse', verse),
    '{"r":"Mark.1.1","w":[{"t":"Ἀρχὴ","lem":"ἀρχή","l":["strong:G0746"],"m":"morph-grk:N-NSF"},' +
      '{"t":"υἱοῦ","m":"morph-grk:N-GSM","w":["A","B"],"edn":"L"}],' +
      '"n":[{"t":"src","b":"Absent in some witnesses.","at":1,"by":"STEP"}]}\n',
  );
  const decomposed = 'é';
  assert.ok(
    serializeRecord('heading', {r: 'Gen.1.1', k: 'h', b: decomposed}).includes(
      decomposed,
    ),
  );
  assert.throws(() => serializeRecord('verse', {r: 'Gen.1.1', sup: null}));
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
    prepared: null,
  },
};

test('manifest checks identity, numbering and the accepted set', async () => {
  validateManifest(manifest);
  assert.throws(() => validateManifest({...manifest, no: 0}));
  assert.throws(() =>
    validateManifest({...manifest, inputs: [{...input, sha256: 'x'}]}),
  );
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

const tvtms = [
  'preamble',
  '#DataStart(Expanded)',
  'SourceType\tSourceRef\tStandardRef\tAction',
  'Eng-KJV\tPsa.51:Title\tPsa.51:Title\tPsalm title',
  'Eng-KJV\tPsa.51:1-2\tPsa.51:1\tRenumber verse',
  'EngTitleMerged\tEsg.A:1\tEsg.A:1\tKeep verse',
  'Hebrew\tGen.1:1\tGen.1:1\tKeep verse',
  'Eng-NRSV\tAde.10:4\tAde.10:4\tKeep verse',
  '#DataEnd(Expanded)',
].join('\n');

test('the NRSVA derivation applies its two rules and the coverage gate stops on any difference', () => {
  const derived = derive(tvtms);
  const list = toList(derived, ['Ps', 'EsthGr']);
  assert.deepEqual(list, {
    Ps: [['51', ['0', '1', '2']]],
    EsthGr: [['A', ['1']]],
  });
  assert.deepEqual(derived.problems, ['Ade.10:4']);
  assert.deepEqual(verifyCoverage(list, list), {missing: [], extra: []});
  assert.deepEqual(verifyCoverage(list, {Ps: [['51', ['1', '2', '3']]]}), {
    missing: ['Ps.51.3'],
    extra: ['Ps.51.0', 'EsthGr.A.1'],
  });
  assert.equal(render(list), render(toList(derive(tvtms), ['Ps', 'EsthGr'])));
  assert.throws(() => verifyInput(bytes('other')));
  assert.equal(INPUT.commit.length, 40);
});
