import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, firstInput, fixture, instance} from './harness.ts';

const text = new TextDecoder();
const tahot = MODULES.get('tahot')!.adapter;
const tagnt = MODULES.get('tagnt')!.adapter;
const records = (bytes: Uint8Array) =>
  text
    .decode(bytes)
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));

/** Register, acquire, map the scheme, prepare, check and index TAHOT from its excerpt. */
async function loaded() {
  const t = instance();
  await t.step('register', 'tahot', {admission: ADMISSION});
  await t.step('acquire', 'tahot', firstInput('tahot'));
  await t.step('scheme', undefined, {
    scheme: 'heb-mt',
    name: 'Hebrew (TAHOT)',
    basis: 'TAHOT Heb references',
    tok: 'step-heb',
    from: 'tahot',
  });
  await t.step('prepare', 'tahot');
  await t.step('check', 'tahot');
  await t.step('index', 'tahot');
  return t;
}

test('TAHOT and TAGNT map real rows without changing supplied values', () => {
  const rows = tahot.read(
    new Map([['tahot-gen-deu.txt', fixture('tahot-excerpt.txt')]]),
  );
  const objects = tahot.map(rows);
  const verse = (label: string) =>
    objects.flatMap(o => o.records).find(r => r.record.r === label)!.record as {
      w: Record<string, unknown>[];
    };
  const first = rows[0] as unknown as {cells: string[]};
  const word = verse('Gen.1.1').w[0];
  assert.equal(
    word.t,
    first.cells[0],
    'Hebrew cell byte for byte, separators included',
  );
  assert.ok(first.cells[10].includes(`=${String(word.lem)}=`));
  assert.deepEqual(
    {l: word.l, m: word.m},
    {l: ['strong:H9003', 'strong:H7225G'], m: 'morph-heb:HR/Ncfsa'},
  );
  // Gen.31.55(32.1): the Hebrew reference is the native verse; X words are reconstructions.
  assert.equal(verse('Gen.32.1').w[0].ref, 'Gen.31.55(32.1)#01=L');
  assert.ok(verse('Gen.4.8').w.some(w => w.rc === 1 && w.type === 'X'));
  assert.deepEqual(tahot.correspondences!(rows).slice(0, 2), [
    {n: 'Gen.32.1', r: 'Gen.31.55', by: 'STEP'},
    {n: 'Gen.32.2', r: 'Gen.32.1', by: 'STEP'},
  ]);
  const greek = tagnt.read(
    new Map([['tagnt-mat-jhn.txt', fixture('tagnt-excerpt.txt')]]),
  );
  const words = tagnt
    .map(greek)
    .flatMap(o => o.records)
    .map(r => r.record as {r: string; w: Record<string, unknown>[]});
  assert.equal(words.find(v => v.r === 'John.1.1')!.w[0].t, 'Ἐν');
  assert.deepEqual(words.find(v => v.r === 'John.7.53')!.w[0].w, [
    'NA28',
    'NA27',
    'Tyn',
    'WH',
    'TR',
    'Byz',
  ]);
  // NA's Mark 12:14 ends inside NRSV 12:15: two fragments with their word spans.
  assert.deepEqual(
    tagnt.correspondences!(greek)
      .filter(line => line.n === 'Mark.12.14')
      .map(({i, nw, r}) => ({i, nw, r})),
    [
      {i: 1, nw: [0, 7], r: 'Mark.12.14'},
      {i: 2, nw: [7, 11], r: 'Mark.12.15'},
    ],
  );
});

test('a text source is prepared, checked and published; Study finds it by reader chapter', async () => {
  const t = await loaded();
  const m = t.manifest('tahot')!;
  assert.equal((m.acceptance as {result: string}).result, 'passed');
  assert.ok(t.present('tahot'));
  assert.deepEqual(m.schemes, ['heb-mt']);
  const rows = t.text.db.prepare(LOOKUPS.L2).all('["tahot"]', '["Gen.31"]') as {
    passage_kind: string;
  }[];
  assert.ok(
    rows.some(row => row.passage_kind === 'r'),
    'reader chapter Gen.31 reaches native Gen.32.1',
  );
  assert.ok(t.evidence.objects.has('schemes/heb-mt/Gen.ndjson'));
});

test('preparing and indexing again write nothing and keep acceptance', async () => {
  const t = await loaded();
  await t.step('prepare', 'tahot');
  assert.equal(t.ctx.counters.objects.put, 0);
  assert.equal(
    (t.manifest('tahot')!.acceptance as {result: string}).result,
    'passed',
  );
  assert.deepEqual(await t.step('check', 'tahot'), {skipped: true});
  assert.deepEqual(await t.step('index', 'tahot'), {skipped: true});
  assert.equal(t.ctx.counters.objects.put, 0);
  // An index interrupted after publication left `indexed` unset; its replay only repairs it.
  const key = 'backup/sources/tahot/manifest.json';
  t.maintenance.objects.set(
    key,
    new TextEncoder().encode(
      JSON.stringify({...t.manifest('tahot'), indexed: null}),
    ),
  );
  assert.deepEqual(await t.step('index', 'tahot'), {skipped: true});
  assert.equal(t.manifest('tahot')!.indexed, '2026-12-18');
  await t.step('index', 'tahot', {force: true});
  assert.equal(t.ctx.counters.d1.rows_written, 0);
  assert.ok(t.present('tahot'));
});

test('an interrupted preparation leaves the source absent until its rerun is checked and indexed', async () => {
  const t = await loaded();
  await t.step('record', 'tahot', {
    file: 'enrichments',
    lines: [{at: 'Gen.1.1.0', e: {k: 'note'}, by: 'CSS-AI'}],
  });
  t.evidence.failPut(1);
  await assert.rejects(t.step('prepare', 'tahot'), /interrupted/);
  assert.equal(t.manifest('tahot')!.acceptance, null);
  assert.equal(t.present('tahot'), false);
  await t.step('prepare', 'tahot');
  await assert.rejects(
    t.step('index', 'tahot'),
    (e: OpError) => e.code === 'check',
  );
  await t.step('check', 'tahot');
  await t.step('index', 'tahot');
  assert.ok(t.present('tahot'));
});

test('a correction is attached as a note, survives fresh acquisition, and gates indexing', async () => {
  const t = await loaded();
  const supplied = records(
    t.evidence.objects.get('text/tahot/Gen.1.ndjson')!,
  )[0].w[1].t;
  const line = {
    at: 'Gen.1.1.1',
    field: 't',
    reads: supplied,
    proposes: 'x',
    note: 'Test note.',
    by: 'CSS-AI',
  };
  await t.step('record', 'tahot', {file: 'corrections', lines: [line]});
  await assert.rejects(
    t.step('index', 'tahot'),
    (e: OpError) => e.code === 'check',
  );
  await t.step('prepare', 'tahot');
  assert.equal(t.ctx.counters.objects.put, 1);
  const gen1 = records(t.evidence.objects.get('text/tahot/Gen.1.ndjson')!)[0];
  assert.equal(gen1.w[1].t, supplied);
  assert.deepEqual(gen1.n, [
    {
      t: 'cor',
      b: 'Test note.',
      at: 1,
      f: 't',
      x: 'x',
      c: gen1.n[0].c,
      by: 'CSS-AI',
    },
  ]);
  // Adding the same line again adds nothing; a re-target may change only at and reads.
  assert.deepEqual(
    await t.step('record', 'tahot', {file: 'corrections', lines: [line]}),
    {lines: 1, changed: false},
  );
  await assert.rejects(
    t.step('record', 'tahot', {
      file: 'corrections',
      lines: [{...line, id: gen1.n[0].c, note: 'Other.'}],
    }),
    (e: OpError) => e.code === 'input',
  );
  t.nextDay();
  t.ctx.cutoff = '2026-12-20T00:00:00Z';
  await t.step('acquire', 'tahot', {...firstInput('tahot'), fresh: true});
  await t.step('prepare', 'tahot');
  await t.step('check', 'tahot');
  await t.step('index', 'tahot');
  assert.ok(t.present('tahot'));
  // A correction that no longer applies stops preparation before any write.
  await t.step('record', 'tahot', {
    file: 'corrections',
    lines: [{id: gen1.n[0].c, at: 'Gen.1.1.2', reads: 'other'}],
  });
  const before = new Map(t.evidence.objects);
  await assert.rejects(
    t.step('prepare', 'tahot'),
    (e: OpError) => e.code === 'correction' && e.items[0].at === 'Gen.1.1.2',
  );
  assert.deepEqual(t.evidence.objects, before);
});

test('a check reports an altered stored word with its location and withdraws on a forced recheck', async () => {
  const t = await loaded();
  const key = 'text/tahot/Gen.1.ndjson';
  const stored = text.decode(t.evidence.objects.get(key)!);
  const altered = stored.replace(
    records(t.evidence.objects.get(key)!)[0].w[1].t,
    'ברא',
  );
  t.evidence.objects.set(key, new TextEncoder().encode(altered));
  await assert.rejects(
    t.step('check', 'tahot', {force: true}),
    (e: OpError) =>
      e.code === 'check' && e.items.some(item => item.at === 'Gen.1.1.1'),
  );
  assert.equal(t.present('tahot'), false);
  assert.equal(
    (t.manifest('tahot')!.acceptance as {result: string}).result,
    'failed',
  );
});

test('literary divisions exist before texts; a metadata-only change keeps sources available', async () => {
  const t = await loaded();
  const unit = (name: string, to: string) => ({
    u: 'heb-mt-1:Gen.1.1',
    name,
    r: [['Gen.1.1', to]],
    by: 'CSS-AI',
  });
  const division = (units: object[]) => ({
    division: 'heb-mt-1',
    units,
    scheme: 'heb-mt',
    basis: 'test',
    books: ['Gen'],
  });
  await t.step('division', undefined, division([unit('Creation', 'Gen.2.3')]));
  assert.equal(
    t.text.db.prepare('SELECT count(*) AS n FROM literary_unit').get()!.n,
    1,
  );
  assert.deepEqual(
    await t.step(
      'division',
      undefined,
      division([unit('In the beginning', 'Gen.2.3')]),
    ),
    {affected: []},
  );
  assert.ok(t.present('tahot'));
  // Reloading the stored units writes nothing further.
  await t.step('division', undefined, {division: 'heb-mt-1'});
  assert.equal(t.ctx.counters.objects.put, 0);
});

test('extract returns stored records and supplied elements within the result room', async () => {
  const t = await loaded();
  const records = (await t.step('extract', 'tahot', {
    object: 'Gen.1',
    what: 'records',
  })) as {records: {r: string}[]; next?: number};
  assert.deepEqual(
    [records.records.map(r => r.r), records.next],
    [['Gen.1.1'], undefined],
  );
  const all = (await t.step('extract', 'tahot', {
    object: 'Gen.1',
    what: 'elements',
  })) as {elements: {object: string}[]};
  assert.ok(all.elements.length > 2);
  assert.ok(all.elements.every(e => e.object === 'Gen.1'));
  // A smaller room returns fewer items, counted in UTF-8 bytes, and the position to continue.
  const size = (i: number) =>
    Buffer.byteLength(JSON.stringify(all.elements[i]));
  t.ctx.room = size(0) + size(1) + 100;
  const part = (await t.step('extract', 'tahot', {
    object: 'Gen.1',
    what: 'elements',
  })) as {elements: unknown[]; next: number};
  assert.equal(part.elements.length, 2);
  assert.ok(Buffer.byteLength(JSON.stringify(part)) <= t.ctx.room);
  const rest = (await t.step('extract', 'tahot', {
    object: 'Gen.1',
    what: 'elements',
    start: part.next,
  })) as {elements: unknown[]};
  assert.deepEqual(rest.elements[0], all.elements[2]);
  // An item that does not fit alone fails without output.
  t.ctx.room = size(0);
  await assert.rejects(
    t.step('extract', 'tahot', {object: 'Gen.1', what: 'elements'}),
    (e: OpError) => e.code === 'input',
  );
});

test('a word row outside the declared reference form fails with its line, not skipped', () => {
  const lines = text.decode(fixture('tahot-excerpt.txt')).split('\n');
  const row = lines.findIndex(line => line.startsWith('Gen.1.1#01'));
  // Before the change this row fell outside the reader's line filter and was dropped.
  lines[row] = lines[row].replace('Gen.1.1#01', 'Gn1.1#01');
  const altered = new TextEncoder().encode(lines.join('\n'));
  assert.throws(
    () => tahot.read(new Map([['tahot-gen-deu.txt', altered]])),
    (e: OpError) =>
      e.code === 'spec' && e.items[0].at === `tahot-gen-deu.txt:${row + 1}`,
  );
  // Without its column heading, an input is not read as data at all.
  const headless = lines.filter(line => !line.startsWith('Eng (Heb) Ref'));
  assert.throws(
    () =>
      tahot.read(
        new Map([
          ['tahot-gen-deu.txt', new TextEncoder().encode(headless.join('\n'))],
        ]),
      ),
    (e: OpError) => e.code === 'spec',
  );
});

test('a support source is published by passage and by topic', async () => {
  const t = instance();
  for (const op of ['register', 'acquire', 'prepare', 'check', 'index'])
    await t.step(
      op as never,
      'uw-tn',
      (op === 'register' ? {admission: ADMISSION} : {}) as never,
    );
  const passage = (ch: string) =>
    t.saids.db.prepare(LOOKUPS.L6).all('["uw-tn"]', ch) as {v: string}[];
  // Verse notes, a verse range and the chapter and book introductions are found by passage.
  assert.ok(passage('John.1').length && passage('Gen.1').length);
  assert.ok(passage('Gen.50').length, 'the book introduction covers Genesis');
  assert.equal(passage('John.2').length, 0);
  const topic = t.saids.db
    .prepare(LOOKUPS.L5)
    .all('["uw-tn"]', '["subj:translate/figs-explicit"]', 0) as unknown[];
  assert.equal(topic.length, 1);
  const stored = records(t.evidence.objects.get('art/uw-tn/Gen.0.ndjson')!);
  assert.equal(stored[0].id, 'note:Gen.d9wn');
  assert.ok(String(stored[0].b).includes('\n\n'), 'escaped breaks decoded');
  assert.ok(!String(stored[0].b).includes('\\n'));
});

test('a note row outside the declared layout fails with its line', () => {
  const tn = MODULES.get('uw-tn')!.adapter;
  const lines = text.decode(fixture('tn-jhn-excerpt.tsv')).split('\n');
  lines[2] = lines[2].replace(/^1:1\t/, '1.1\t');
  assert.throws(
    () =>
      tn.read(
        new Map([['tn_JHN.tsv', new TextEncoder().encode(lines.join('\n'))]]),
      ),
    (e: OpError) => e.code === 'spec' && e.items[0].at === 'tn_JHN.tsv:3',
  );
});
