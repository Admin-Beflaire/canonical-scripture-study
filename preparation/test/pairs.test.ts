/** The sources of plain passage pairs: step-ot-in-nt, step-ot-parallels and bible-quotations. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {loadLicences} from '../src/common/licences.ts';
import type {Rec} from '../src/context.ts';
import type {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, instance} from './harness.ts';

const encode = (rows: unknown) =>
  new TextEncoder().encode(JSON.stringify(rows));
/** Stands where the source has quotation wording or a heading. */
const WORDING = 'Synthetic wording';

/** The relations of a source, as `id` and the labels of both ends. */
function relations(id: string, rows: unknown[]) {
  const {adapter} = MODULES.get(id)!;
  const objects = adapter.map(
    adapter.read(new Map([['rows.json', encode(rows)]])),
  );
  return objects.flatMap(o => o.records.map(r => r.record));
}
const ends = (record: Rec) =>
  [record.a, record.b].map(end => (end as {n: unknown}).n);
const refuses = (id: string, rows: unknown[]) =>
  assert.throws(
    () => relations(id, rows),
    (e: OpError) =>
      e.code === 'spec' &&
      !JSON.stringify([e.message, e.items]).includes(WORDING),
  );

test('OT in NT gives one relation per unbroken passage and never the quotation wording', () => {
  const found = relations('step-ot-in-nt', [
    ['Acts.7:2-21', 'Gen.37:4, 11, 28;Exod.7:1-12:51;Gen.37:11', WORDING],
    ['Matt.12:40', 'Jonah.1:17 ff', WORDING],
  ]);
  assert.deepEqual(found.map(ends), [
    [['Acts.7.2', 'Acts.7.21'], 'Gen.37.4'],
    [['Acts.7.2', 'Acts.7.21'], 'Gen.37.11'],
    [['Acts.7.2', 'Acts.7.21'], 'Gen.37.28'],
    [
      ['Acts.7.2', 'Acts.7.21'],
      ['Exod.7.1', 'Exod.12.51'],
    ],
    ['Matt.12.40', 'Jonah.1.17'],
  ]);
  assert.deepEqual(found[0].b, {s: 'Gen.37:4, 11, 28', n: 'Gen.37.4'});
  assert.ok(!JSON.stringify(found).includes(WORDING));
});

test('OT in NT marks Hebrew verse numbers and corrects a misprint with a note', () => {
  const found = relations('step-ot-in-nt', [
    ['John.17:12', 'Ps.41:10', WORDING],
    ['John.13:18', 'Ps.41:9', WORDING],
    ['Luke.11:30-31', '2Kgs.10:1', WORDING],
  ]);
  const byId = new Map(found.map(record => [record.id, record]));
  assert.ok(byId.has('John.13.18~Ps.41.9'));
  assert.deepEqual(byId.get('John.17.12~heb-mt:Ps.41.10')!.b, {
    s: 'Ps.41:10',
    n: 'heb-mt:Ps.41.10',
  });
  const corrected = byId.get('Luke.11.30-Luke.11.31~1Kgs.10.1')!;
  assert.deepEqual(corrected.b, {s: '2Kgs.10:1', n: '1Kgs.10.1'});
  assert.deepEqual(corrected.n, [
    {t: 'ed', b: 'The list has 2Kgs.10:1, a misprint.', by: 'CSS'},
  ]);
});

test('OT Parallels reads whole chapters, inherited books and its misprint, without headings', () => {
  const all = relations('step-ot-parallels', [
    [WORDING, '1Sam.31', '1Chr.10'],
    [WORDING, '2Kgs.1:1; 3:4-5', '2Chr.20:1-3'],
    [WORDING, '1Kgs.12:25-31', '2Chr.11:5-13-17'],
    [WORDING, '2Kgs.25:27-30', 'Jer.52:31-34; 52:31-34'],
  ]);
  const found = all.filter(({by}) => by === 'STEP');
  const chronicles = ['2Chr.20.1', '2Chr.20.3'];
  assert.deepEqual(found.map(ends), [
    [
      ['1Sam.31.1', '1Sam.31.13'],
      ['1Chr.10.1', '1Chr.10.14'],
    ],
    ['2Kgs.1.1', chronicles],
    [['2Kgs.3.4', '2Kgs.3.5'], chronicles],
    [
      ['2Kgs.25.27', '2Kgs.25.30'],
      ['Jer.52.31', 'Jer.52.34'],
    ],
    [
      ['1Kgs.12.25', '1Kgs.12.31'],
      ['2Chr.11.5', '2Chr.11.17'],
    ],
  ]);
  assert.ok(!JSON.stringify(found).includes(WORDING));
});

test('parallels added from the Hebrew text have their own label and stand once', () => {
  const all = relations('step-ot-parallels', []);
  const ids = all.map(({id}) => String(id));
  assert.equal(new Set(ids).size, 51);
  assert.ok(all.every(({by}) => by === 'CSS'));
  assert.ok(ids.includes('Ps.40.13-Ps.40.17~Ps.70.1-Ps.70.5'));
  assert.ok(ids.includes('Josh.15.13-Josh.15.19~Judg.1.10-Judg.1.15'));
});

const quotation = (a: string, b: string, source: string) => ({
  scripture_reference: a,
  quoted_from: b,
  source,
});

test('the same quotation in both lists of the database stays two records', () => {
  const found = relations('bible-quotations', [
    quotation('1 Peter 2:6', 'Isaiah 28:16', 'bible-researcher.com'),
    quotation('1 Peter 2:6', 'Isaiah 28:16', 'kalvesmaki.com'),
    quotation('Matthew 12:18-21', 'Isaiah 42:1-4', 'kalvesmaki.com'),
  ]);
  assert.deepEqual(
    found.map(({id, by}) => [id, by]),
    [
      ['1Pet.2.6~Isa.28.16~bible-researcher', 'bible-researcher'],
      ['1Pet.2.6~Isa.28.16~kalvesmaki', 'kalvesmaki'],
      ['Matt.12.18-Matt.12.21~Isa.42.1-Isa.42.4~kalvesmaki', 'kalvesmaki'],
    ],
  );
});

test('other layouts, unknown verses and repeated pairs are refused', () => {
  for (const row of [
    ['Matt.1:23', 'Isa.7:14'],
    ['Matt.1:23', 'Isa.7:99', WORDING],
    ['Matt.1:23', 'Isa.7:14-12', WORDING],
    ['Matt.1:23', 'Isaiah 7', WORDING],
    ['Matt.1:23', '', WORDING],
  ])
    refuses('step-ot-in-nt', [row]);
  const row = ['Matt.1:23', 'Isa.7:14', WORDING];
  refuses('step-ot-in-nt', [row, row]);
  for (const row of [
    quotation('Matthew 1:23', 'Isaiah 7:14', 'elsewhere'),
    quotation('Matthew 1:23', 'Tobit 4:15', 'kalvesmaki.com'),
    {...quotation('Matthew 1:23', 'Isaiah 7:14', 'kalvesmaki.com'), extra: ''},
  ])
    refuses('bible-quotations', [row]);
});

test('a pair is found from both ends, also by its Hebrew number; a changed record fails the check', async () => {
  const id = 'step-ot-in-nt';
  const t = instance();
  t.ctx.licences = loadLicences(
    new URL('../../collection/licences/', import.meta.url),
  );
  const rows = [
    ['John.17:12', 'Ps.41:10', WORDING],
    ['Luke.11:30-31', '2Kgs.10:1', WORDING],
  ];
  t.web.routes.set(
    MODULES.get(id)!.source.inputs[0].url!,
    () => new Response(encode(rows)),
  );
  await t.step('scheme', undefined, {
    scheme: 'heb-mt',
    name: 'h',
    basis: 'b',
    tok: 'none',
    set: [{n: 'Ps.41.10', r: 'Ps.41.9', by: 'CSS-AI'}],
  });
  await t.step('register', id, {admission: ADMISSION});
  for (const op of ['acquire', 'prepare', 'check', 'index'] as const)
    await t.step(op, id);
  assert.deepEqual(t.manifest(id)!.schemes, ['heb-mt', 'nrsva']);
  const found = (chapter: string) =>
    t.saids.db.prepare(LOOKUPS.L6).all(JSON.stringify([id]), chapter).length;
  for (const chapter of ['John.17', 'Ps.41', 'Luke.11', '1Kgs.10'])
    assert.equal(found(chapter), 1, chapter);
  assert.equal(found('2Kgs.10'), 0);
  const key = `rel/${id}/Luke.ndjson`;
  const good = new TextDecoder().decode(t.evidence.objects.get(key)!);
  for (const [from, to] of [
    ['1Kgs.10.1"}', '1Kgs.10.2"}'],
    ['a misprint', 'an error'],
  ]) {
    assert.ok(good.includes(from));
    t.evidence.objects.set(
      key,
      new TextEncoder().encode(good.replace(from, to)),
    );
    await assert.rejects(t.step('check', id, {force: true}));
  }
});
