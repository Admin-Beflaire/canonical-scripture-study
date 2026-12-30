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
  assert.equal(articles.size, 4);
  assert.ok(articles.has('note:tyndale-dictionary/box.AaronThePriest'));
  /* A headword in the inverted form is also found by its first part. */
  assert.ok(keys.includes('subj:asareel, asarel'));
  assert.ok(keys.includes('subj:asareel'));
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
  const {articles} = await indexed('tyndale-notes');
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
  /* A fraction stands apart from its whole number. */
  assert.ok([...articles.values()].some(({b}) => String(b).includes('8 1/3')));
});

/** The articles of the handbooks after a change to one of their files. */
async function articlesOf(name: string, change: (xml: string) => string) {
  const {adapter, source} = MODULES.get('ubs-realia')!;
  const inputs = new Map(
    source.inputs.map(input => {
      const bytes = fixture(FIXTURES[input.name]);
      const xml = new TextDecoder().decode(bytes);
      return [
        input.name,
        input.name === name ? new TextEncoder().encode(change(xml)) : bytes,
      ] as const;
    }),
  );
  return adapter
    .map(adapter.read(inputs))
    .flatMap(({records}) => records.map(({record}) => record));
}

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
  /* Repeated blocks, verses after their word and a lemma outside its element. */
  assert.match(
    String(articles.get('note:ubs-realia/flora.3.1')!.b),
    /ἄλφιτον.*σπέρμα/s,
  );
  assert.match(String(sickle.b), /\n- מַגָּל magal: Jer\.50\.16, Joel\.4\.13\n/);
  assert.ok(
    (articles.get('note:ubs-realia/realia.4.9')!.k as string[]).includes(
      'lemma:λαγχάνω',
    ),
  );
});

test('the handbooks lose what is about the handbook or about other languages', async () => {
  const name = 'fauna.xml';
  const body = await articlesOf(name, xml =>
    xml.replace(
      '</Thematic_Lexicon>',
      [
        '0|Contents',
        '0.1|Introduction',
        '4.1|Introduction to snakes',
        '9|Selected Bibliography',
        '9.1|Texts',
      ]
        .map(entry => entry.split('|'))
        .map(
          ([key, title]) =>
            `<ThemLex_Entry Key="${key}"><Title>${title}</Title><Sections><Section><Paragraphs><Paragraph>Wording.</Paragraph></Paragraphs></Section></Sections></ThemLex_Entry>`,
        )
        .join('') +
        '<ThemLex_Entry Key="4.2"><Title>Skink</Title><Sections><Section Content="translation"><Heading>Translation:</Heading><Paragraphs><Paragraph>Use a local word.</Paragraph><Paragraph>In 00301103000002 it is a lizard.</Paragraph><Paragraph>The Hebrew word is rare.</Paragraph></Paragraphs></Section></Sections></ThemLex_Entry></Thematic_Lexicon>',
    ),
  );
  const ids = body.map(({id}) => String(id).split('/')[1]);
  assert.ok(ids.includes('fauna.4.1'), 'the introduction of a chapter stays');
  assert.ok(!ids.some(id => /^fauna\.[09](\.|$)/.test(id)), 'and under them');
  const text = (handbook: string) =>
    body
      .filter(({id}) => String(id).includes(`/${handbook}`))
      .map(({b}) => String(b))
      .join('\n');
  assert.match(text('fauna'), /# Description:/);
  assert.equal(
    text('fauna.4.2'),
    '# Translation:\n\nUse a local word.\n\nIn Lev.11.30 (Hebrew numbering) it is a lizard.\n\nThe Hebrew word is rare.',
    'a section that discusses a verse or a word stays whole',
  );
  assert.doesNotMatch(text('fauna.2'), /# Translation/);
  assert.match(text('realia'), /# Translation:/);
});

test('Josephus gives each chapter in Greek, by section and chapter', async () => {
  const {articles, keys} = await indexed('josephus');
  assert.deepEqual(
    [...articles.keys()],
    ['', '.1', '.26', '.55', '.85', '.109', '.143'].map(
      n => `note:josephus/ant.18${n}`,
    ),
  );
  const chapter = articles.get('note:josephus/ant.18.109')!;
  assert.equal(chapter.h, 'Josephus, Antiquities 18, chapter 5 (18.109–120)');
  assert.match(String(chapter.b), /^§109 .*§120 /s);
  assert.doesNotMatch(String(chapter.b), /Now some of the Jews/);
  assert.ok(keys.includes('note:josephus/ant.18.116'));
  assert.ok(keys.includes('note:josephus/ant.18.ch5'));
  const contents = String(articles.get('note:josephus/ant.18')!.b).split(
    '\n\n',
  );
  assert.equal(contents.length, 6);
  assert.match(contents[4], /^ant\.18\.ch5 \(18\.109–120\): \S/);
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
  /* Two joined words are as much a loss as a missing one. */
  assert.match(
    differs(r => (r.b = String(r.b).replace(' ', '')))!,
    /^b: lacks/,
  );
  assert.match(
    differs(r => delete r.p)!,
    /^p/,
  );
});

test('the check notices a section left out of a Josephus unit', () => {
  const {adapter, source} = MODULES.get('josephus')!;
  const inputs = new Map(
    source.inputs
      .filter(i => FIXTURES[i.name])
      .map(i => [i.name, fixture(FIXTURES[i.name])]),
  );
  /* Without the section in the unit's own words, only the book as a whole can tell. */
  const elements = adapter
    .read(inputs)
    .map(element => ({...element, supplied: ''}));
  const stored = new Map(
    adapter.map(elements).map(({key, records}) => [
      key,
      records.map(({record}) => ({
        ...record,
        b: String(record.b).replace(/\n\n§117 [^\n]*/, ''),
      })),
    ]),
  );
  assert.match(
    adapter.check(elements, stored).at(-1)!.detail!,
    /the book's words differ/,
  );
});
