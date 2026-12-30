/** The CATSS Parallel module on synthetic files: the wording is invented, the layout is that of the source. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MODULES} from '../src/modules.ts';
import {loadLicences} from '../src/common/licences.ts';
import type {Rec} from '../src/context.ts';
import {greek, greekSupplied, hebrew} from '../sources/catss/script.ts';
import {ADMISSION, instance} from './harness.ts';

const module = MODULES.get('catss')!;
const encode = (text: string) => new TextEncoder().encode(text);

const FILES: Record<string, string> = {
  '01.Genesis.par': `Gen 1:1
B/MLK	E)N LO/GW|
)B =;)M	--- {x}
--+	KALO/S [2a]
W/)B	KAI\\ QEO\\S [2]

Gen 1:2
)B {d}	QEO\\S {d} {...LO/GOS} [18]

Gen 1:4
MLK	QEO\\S {#}
)B	LO/GOS {---%}

Gen 1:3
)B	--- ''
MLK	--- ''
`,
  '08.JudgesB.par': 'JudgB 1:1\n)B	QEO\\S\n',
  '17.1Esdras.par': `1Esdr 1:1
)B	QEO\\S [cc35.1]
MLK	LO/GOS [e1.2]

1Esdr 1:2
--+ ''	QEO\\S
`,
  '19.Neh.par': 'Neh 1:1\n)B	QEO\\S\n)B	QEO\\S [2]\n',
  '27.Sirach.par': `${'\n'.repeat(846)}Sir 1:19\n)B 3	---\n`,
  '20.Psalms.par': `Ps 71:3
)B	QEO\\S [70.3] LO/GOS [70.3]
MLK	KALO/S [70.3a] QEO\\S [70.3b]
`,
  '43.Lam.par': 'Lam 1:1\n--+	QEO\\S\n\nLam 1:2\n)B	QEO\\S\n',
};

function inputs(files: Record<string, string> = FILES) {
  return new Map(
    module.source.inputs.map(({name}) => [name, encode(files[name] ?? '')]),
  );
}

const relations = (files?: Record<string, string>) =>
  new Map(
    module.adapter
      .map(module.adapter.read(inputs(files)))
      .flatMap(({records}) => records)
      .map(({record}) => [String(record.id), record]),
  );

const ends = ({a, b}: Rec) => [a, b].map(end => Object.values(end as Rec));

test('the transliteration becomes letters, and a token that is not one stays as supplied', () => {
  assert.equal(hebrew('W/)M =;$MC .rd'), 'ו/אם =;שׁמץ .rd');
  assert.equal(greek("TOU=S {..^DI'} [35c]"), 'τοῦς {..^δι᾿} [35c]');
  assert.equal(hebrew('MEK'), 'MEK');
  // The mark of words added later in Job, there and back.
  assert.equal(greek('QEO\\S {---%}'), 'θεὸς {later}');
  assert.equal(greekSupplied('θεὸς {later}'), 'QEO\\S {---%}');
});

test('each Hebrew verse is paired with the Greek verses its lines name', () => {
  const all = relations();
  assert.deepEqual(all.get('Gen.1.1~lxx:Gen.1.1'), {
    id: 'Gen.1.1~lxx:Gen.1.1',
    a: {s: 'Gen 1:1', n: 'Gen.1.1'},
    b: {s: 'Gen 1:1', n: 'lxx:Gen.1.1'},
    ev: [
      ['ב/מלך', 'ἐν λόγῳ'],
      ['אב =;אם', '--- {x}'],
    ],
    by: 'CATSS',
  });
  // A letter in the number is kept; a number that repeats `b` is not.
  assert.deepEqual(all.get('Gen.1.1~lxx:Gen.1.2')!.ev, [
    ['--+', 'καλός [2a]'],
    ['ו/אב', 'καὶ θεὸς'],
  ]);
  // A line that names one verse twice stands there once.
  assert.deepEqual(all.get('Ps.71.3~lxx:Ps.70.3')!.ev, [
    ['אב', 'θεὸς λόγος'],
    ['מלך', 'καλός [70.3a] θεὸς [70.3b]'],
  ]);
  // The number of a quoted doublet is not the verse of the line.
  assert.deepEqual(all.get('Gen.1.2~lxx:Gen.1.2')!.ev, [
    ['אב {d}', 'θεὸς {d} {...λόγος} [18]'],
  ]);
  // Both marks of words added later are one.
  assert.deepEqual(all.get('Gen.1.4~lxx:Gen.1.4')!.ev, [
    ['מלך', 'θεὸς {later}'],
    ['אב', 'λόγος {later}'],
  ]);
  assert.ok(all.has('Judg.1.1~lxx:Judg.1B.1'));
  assert.ok(all.has('Neh.1.1~lxx:Ezra.11.1'));
  assert.ok(all.has('Neh.1.1~lxx:Ezra.11.2'));
  assert.ok(all.has('Lam.1.1~lxx:Lam.1.1'));
  assert.ok(all.has('lxx:Lam.0.1~lxx:Lam.0.1'));
});

test('a verse without a counterpart says so, and 1 Esdras names its Hebrew verses', () => {
  const all = relations();
  assert.deepEqual(ends(all.get('Gen.1.3~---')!), [
    ['Gen 1:3', 'Gen.1.3'],
    ['---', 'Gen.1.3'],
  ]);
  assert.deepEqual(ends(all.get('2Chr.35.1~lxx:1Esd.1.1')!), [
    ['[cc35.1]', '2Chr.35.1'],
    ['1Esdr 1:1', 'lxx:1Esd.1.1'],
  ]);
  assert.ok(all.has('Ezra.1.2~lxx:1Esd.1.1'));
  assert.deepEqual(ends(all.get('--+~lxx:1Esd.1.2')!), [
    ['--+', 'lxx:1Esd.1.2'],
    ['1Esdr 1:2', 'lxx:1Esd.1.2'],
  ]);
  // A corrected heading, for a verse that Rahlfs does not number.
  assert.deepEqual(ends(all.get('lxx:Sir.3.19~---')!), [
    ['Sir 3:19', 'lxx:Sir.3.18'],
    ['---', 'lxx:Sir.3.18'],
  ]);
});

test('long and broken lines are joined; other layouts are refused', () => {
  const ev = (text: string) =>
    relations({'01.Genesis.par': `Gen 1:1\n${text}\n`}).get(
      'Gen.1.1~lxx:Gen.1.1',
    )!.ev;
  assert.deepEqual(ev(')B	QEO\\S #\n#	LO/GOS'), [['אב', 'θεὸς λόγος']]);
  assert.deepEqual(ev(')B	QEO\\S\n LO/GOS'), [['אב', 'θεὸς λόγος']]);
  for (const text of [
    'Gen 1:1\n)B	QEO\\S	LO/GOS\n',
    'Exod 1:1\n)B	QEO\\S\n',
    ')B	QEO\\S\n',
  ])
    assert.throws(() => relations({'01.Genesis.par': text}));
});

test('the source is prepared, checked and indexed from both verses; a changed pair fails the check', async () => {
  const t = instance();
  t.ctx.licences = loadLicences(
    new URL('../../collection/licences/', import.meta.url),
  );
  const files = inputs();
  for (const {name, url} of module.source.inputs)
    t.web.routes.set(url!, () => new Response(files.get(name)!.slice()));
  await t.step('register', 'catss', {admission: ADMISSION});
  await t.step('acquire', 'catss');
  for (const [scheme, set] of [
    ['heb-mt', []],
    [
      'lxx',
      [
        ['Lam.0.1', null],
        ['Judg.1B.1', 'Judg.1.1'],
        ['Ezra.11.1', 'Neh.1.1'],
        ['Ezra.11.2', 'Neh.1.2'],
      ].map(([n, r]) => ({n, r, by: 'CSS-AI'})),
    ],
  ] as const)
    await t.step('scheme', undefined, {
      scheme,
      name: scheme,
      basis: 'test',
      tok: 'none',
      set,
    });
  for (const op of ['prepare', 'check', 'index'] as const)
    await t.step(op, 'catss');
  const key = 'rel/catss/Gen.ndjson';
  const good = new TextDecoder().decode(t.evidence.objects.get(key)!);
  for (const [from, to] of [
    ['אם', 'אב'],
    ['λόγῳ', 'λόγου'],
    ['lxx:Gen.1.2"', 'lxx:Gen.1.3"'],
  ]) {
    assert.ok(good.includes(from));
    t.evidence.objects.set(key, encode(good.replace(from, to)));
    await assert.rejects(t.step('check', 'catss', {force: true}));
  }
});

test('1 Esdras references with a space or a dot name their Hebrew verse', () => {
  const all = relations({
    '17.1Esdras.par':
      '1Esdr 5:12\n)B\tQEO\\S [e2 10]\nMLK\tLO/GOS [cc.35.27]\n',
  });
  assert.deepEqual(all.get('Ezra.2.10~lxx:1Esd.5.12')!.ev, [['אב', 'θεὸς']]);
  assert.ok(all.has('2Chr.35.27~lxx:1Esd.5.12'));
});
