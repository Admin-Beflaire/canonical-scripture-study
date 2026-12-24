/** Dictionary, study notes, realia and Josephus, prepared from excerpts of their real inputs. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords} from '@css/contracts/src/data/index.ts';
import type {Rec} from '../src/context.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, FIXTURES, fixture, instance} from './harness.ts';

/** Run a source to its index from the inputs that have a fixture. */
async function indexed(id: string, scheme?: Rec) {
  const t = instance();
  if (scheme) await t.step('scheme', undefined, scheme);
  await t.step('register', id, {admission: ADMISSION});
  await t.step('acquire', id, {
    files: MODULES.get(id)!.source.inputs.filter(i => FIXTURES[i.name]),
  });
  for (const op of ['prepare', 'check', 'index'] as const) await t.step(op, id);
  assert.equal(t.present(id, t.saids.db), true);
  const articles = new Map(
    [...t.evidence.objects]
      .filter(([key]) => key.startsWith(`art/${id}/`))
      .flatMap(([, bytes]) => readRecords(bytes))
      .map(({record}) => [String(record.id), record]),
  );
  const keys = t.saids.db
    .prepare('SELECT DISTINCT k FROM entry')
    .all()
    .map(row => String(row.k));
  return {t, articles, keys};
}

test('dictionary articles, text boxes and charts are linked and found by headword', async () => {
  const {articles, keys} = await indexed('tyndale-dictionary');
  assert.deepEqual([...articles.keys()].sort(), [
    'note:tyndale-dictionary/Aaron',
    'note:tyndale-dictionary/box.AaronThePriest',
    'note:tyndale-dictionary/chart.TheHebrewCalendar',
  ]);
  const aaron = articles.get('note:tyndale-dictionary/Aaron')!;
  assert.match(
    String(aaron.b),
    /^# AARON\n\nMoses’ brother.*\[\[note:tyndale-dictionary\/box\.AaronThePriest\]\]/s,
  );
  assert.doesNotMatch(String(aaron.b), /<|IsraelHistoryof\]\]/);
  assert.ok((aaron.refs as Rec[]).some(({s}) => s === 'Exod.6.18-20'));
  assert.match(
    String(articles.get('note:tyndale-dictionary/chart.TheHebrewCalendar')!.b),
    /\n\nMonth \| Today’s Calendar \| Bible Reference \| Israel’s Holidays\n\n/,
  );
  assert.ok(keys.includes('subj:aaron'));
});

test('study notes give each passage its note in the numbering of the verse list', async () => {
  const {articles, t} = await indexed('tyndale-notes');
  const creation = articles.get('note:tyndale-notes/Gen.1.1-2.3')!;
  assert.deepEqual(creation.p, [{s: 'Gen.1.1-2.3', n: ['Gen.1.1', 'Gen.2.3']}]);
  assert.deepEqual(articles.get('note:tyndale-notes/IICor.13.14')!.p, [
    {s: '2Cor.13.14', n: '2Cor.13.13'},
  ]);
  assert.deepEqual(articles.get('note:tyndale-notes/intro.GenIntro')!.p, [
    {s: 'Gen.1.1-50.26', n: 'Gen.1.1'},
  ]);
  assert.match(
    String(articles.get('note:tyndale-notes/summary.GenesisIntroSummary')!.b),
    /\n\n\[\[note:tyndale-notes\/intro\.GenIntro\]\]$/,
  );
  const linked = t.saids.db
    .prepare('SELECT count(*) AS n FROM source WHERE id = ?')
    .get('tyndale-notes')!.n;
  assert.equal(linked, 1);
});

test('realia entries are addressed by lemma, subject and verses of their own numbering', async () => {
  const {articles, keys} = await indexed('ubs-realia', {
    scheme: 'heb-mt',
    name: 'Hebrew',
    basis: 'Fixture',
    tok: 'reference-only',
    set: ['Num.17.23', 'Deut.23.26', 'Joel.4.13'].map(n => ({
      n,
      r: null,
      by: 'CSS-AI',
    })),
  });
  const sickle = articles.get('note:ubs-realia/realia.1.1.6')!;
  assert.deepEqual((sickle.p as Rec[])[0], {
    s: 'H00501600900014',
    n: 'heb-mt:Deut.16.9',
  });
  assert.ok((sickle.p as Rec[]).some(({n}) => n === 'Mark.4.29'));
  assert.match(String(sickle.b), /\[\[note:ubs-realia\/realia\.2\.15\.1\]\]/);
  assert.doesNotMatch(String(sickle.b), /<|\d{14}|WEB-/);
  assert.match(
    String(articles.get('note:ubs-realia/fauna.2.3')!.b),
    /^- 2\.3\.1 Baboon \[\[note:ubs-realia\/fauna\.2\.3\.1\]\]/,
  );
  assert.ok(keys.includes('subj:sickle') && keys.includes('subj:almond'));
  assert.ok(keys.some(key => key.startsWith('lemma:')));
});

test('Josephus joins each English section with the Greek it covers', async () => {
  const {articles, keys} = await indexed('josephus');
  const john = articles.get('note:josephus/ant.18.116')!;
  assert.equal(john.h, 'Josephus, Antiquities 18.116–119');
  assert.match(String(john.b), /^Now some of the Jews.*\n\n§116 .*§119 /s);
  assert.deepEqual(john.k, [
    'note:josephus/ant.18.117',
    'note:josephus/ant.18.118',
    'note:josephus/ant.18.119',
  ]);
  assert.ok(keys.includes('note:josephus/ant.18.118'));
});

test('the check of articles notices a changed wording, key and passage', () => {
  const {adapter, source} = MODULES.get('tyndale-notes')!;
  const [{name}] = source.inputs;
  const elements = adapter.read(new Map([[name, fixture(FIXTURES[name])]]));
  const differs = (change: (record: Rec) => void) => {
    const stored = new Map(
      adapter
        .map(elements)
        .map(({key, records}) => [
          key,
          structuredClone(records.map(({record}) => record)),
        ]),
    );
    change(stored.get('art/tyndale-notes/gen.ndjson')![0]);
    return adapter.check(elements, stored)[0]?.detail;
  };
  assert.equal(
    differs(() => {}),
    undefined,
  );
  assert.match(
    differs(r => (r.b = `${String(r.b)} more`))!,
    /^b/,
  );
  assert.match(
    differs(r => delete r.p)!,
    /^p/,
  );
});
