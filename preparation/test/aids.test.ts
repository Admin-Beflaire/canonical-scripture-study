/** The language aids of W11d, prepared from excerpts of their real inputs. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  entryKey,
  readRecords,
  serializeObject,
} from '@css/contracts/src/data/index.ts';
import type {Rec} from '../src/context.ts';
import {fieldsWithPreserved} from '../src/checks/compare.ts';
import {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {repairReferences} from '../sources/tflsj/references.ts';
import {ADMISSION, FIXTURES, fixture, instance} from './harness.ts';

const text = new TextDecoder();

/** Run a source to its index; returns the instance and its articles by id. */
async function indexed(id: string, t = instance()) {
  await t.step('register', id, {admission: ADMISSION});
  await t.step('acquire', id);
  const scheme = MODULES.get(id)!.source.refscheme;
  if (scheme === 'heb-mt')
    await t.step('scheme', undefined, {
      scheme,
      name: scheme,
      basis: 'test',
      tok: 'none',
      set: [],
    });
  for (const op of ['prepare', 'check', 'index'] as const) await t.step(op, id);
  assert.equal(t.present(id, t.saids.db), true);
  const articles = new Map(
    [...t.evidence.objects]
      .filter(([key]) => key.startsWith(`art/${id}/`))
      .flatMap(([, bytes]) => readRecords(bytes))
      .map(({record}) => [String(record.id), record]),
  );
  return {t, articles};
}

/** The keys under which a source's entry index leads to an article. */
const keysOf = (t: ReturnType<typeof instance>) =>
  t.saids.db
    .prepare('SELECT k FROM entry ORDER BY k')
    .all()
    .map(row => String(row.k));

/** Prepare a source from its fixture after a change to the text of one input. */
function altered(id: string, name: string, change: (input: string) => string) {
  const t = instance();
  const input = MODULES.get(id)!.source.inputs.findIndex(i => i.name === name);
  const {url} = MODULES.get(id)!.source.inputs[input];
  const body = change(text.decode(fixture(FIXTURES[name])));
  t.web.routes.set(url!, () => new Response(body));
  return indexed(id, t);
}
const refused = (code: string, message: RegExp) => (error: unknown) =>
  error instanceof OpError &&
  error.code === code &&
  message.test(error.message);

test('morphology codes become one article each with all four supplied lines', async () => {
  const {articles, t} = await indexed('tehmc');
  assert.deepEqual(keysOf(t), [
    'morph-heb:HNcfsa',
    'morph-heb:HR',
    'morph-heb:HVqp3ms',
    'note:tehmc/brief',
    'note:tehmc/elements',
    'subj:brief lexical morphology codes',
    'subj:morphology',
    'subj:the elements of morphology',
  ]);
  assert.match(
    String(articles.get('note:tehmc/elements')!.b),
    /^These codes are used in the tagged texts.*Voice, Determined by Stem/s,
  );
  await assert.rejects(
    altered('tehmc', 'tehmc.txt', s => s.replace('THE ELEMENTS OF', 'X')),
    refused('spec', /explanatory section/),
  );
  const brief = articles.get('note:tehmc/brief')!;
  assert.match(
    String(brief.b),
    /^These codes .*\nN:N--LG\tJudean\tProper Name of a Location in Gentilic sense$/s,
  );
  const verb: Rec = articles.get('morph-heb:HVqp3ms')!;
  assert.deepEqual(Object.keys(verb), ['id', 'h', 'b', 'by', 'el', 'ex']);
  assert.equal(verb.h, 'Verb : Qal Perfect Third Singular Masculine');
  assert.match(String(verb.el), /^Function=Verb/);
});

test('names of forms lose the derived interpretation, and three Greek names follow their code', () => {
  const read = (
    id: string,
    prefix: string,
    codes: readonly (readonly [string, string, string])[],
  ) => {
    const lines = codes.flatMap(([code, el, h]) => [
      '$',
      `${code}\t${el}`,
      `\t${h}`,
      '\texplanation',
      '\texample',
    ]);
    const file = [
      prefix,
      'BRIEF LEXICAL MORPHOLOGY CODES:',
      '===',
      'Code\tExample in English\tMeaning',
      'FULL MORPHOLOGY CODES:',
      '===',
      'THE ELEMENTS OF MORPHOLOGY:',
      ...lines,
      '',
    ].join('\n');
    const {adapter} = MODULES.get(id)!;
    const elements = adapter.read(
      new Map([[`${id}.txt`, new TextEncoder().encode(file)]]),
    );
    return adapter
      .map(elements)
      .flatMap(o => o.records.map(r => r.record))
      .filter(r => String(r.id).startsWith('morph-'));
  };
  const names = [
    [
      '"Verb : Piel (Intensive/resultive/transtive, Active) Perfect (Past/present Indicative) Third Singular Masculine"',
      'Verb : Piel Perfect Third Singular Masculine',
    ],
    [
      '"Verb : Qal (Simple, Active) Imperfect (Future/present Jussive) Third Singular Masculine"',
      'Verb : Qal Imperfect (Jussive) Third Singular Masculine',
    ],
    [
      '"Verb : Niphal (Simple, Passive) Imperfect (Future/present Indicative/jussive) Third Singular Masculine"',
      'Verb : Niphal Imperfect (Indicative/jussive) Third Singular Masculine',
    ],
    [
      '"Noun Common (Singular Masculine, Absolute)"',
      'Noun Common (Singular Masculine, Absolute)',
    ],
  ];
  assert.deepEqual(
    read(
      'tehmc',
      'TEHMC - ',
      names.map(([name], i) => [`HV${i}`, 'Function=Verb', name] as const),
    ).map(r => r.h),
    names.map(([, plain]) => plain),
  );
  const wrong =
    'Tense=Present; Voice=Active; Form=Participle; Case=Dative; Number=Singular';
  const [accusative, imperative] = read('tegmc', 'TEGMC - ', [
    ['V-PEP-ASM', wrong, 'Verb Present Active Participle Dative'],
    ['V-RMM-2S', 'Mood=Indicative', 'Verb Perfect Middle Indicative'],
  ]);
  assert.deepEqual(accusative, {
    id: 'morph-grk:V-PEP-ASM',
    h: 'Verb Present Middle or Passive Participle Accusative Singular Masculine',
    by: 'STEP',
    el: 'Tense=Present; Voice=Middle or Passive; Form=Participle; Case=Accusative; Number=Singular',
  });
  assert.equal(imperative.h, 'Verb Perfect Middle Imperative 2nd Singular');
  assert.equal(imperative.el, 'Mood=Imperative');
  assert.equal(imperative.b, 'explanation');
  assert.throws(
    () =>
      read('tegmc', 'TEGMC - ', [['V-RMM-2S', 'Mood=Imperative', 'Changed']]),
    refused('spec', /has changed/),
  );
});

test('TEGMC omits only the working-layout table and refuses any other irregular record', async () => {
  const {articles} = await indexed('tegmc');
  assert.deepEqual(
    [...articles.keys()],
    [
      'note:tegmc/brief',
      ...['N-NSM', 'N-DSF', 'PREP', 'V-PMO-1S', 'CONJ'].map(
        c => `morph-grk:${c}`,
      ),
    ],
  );
  await assert.rejects(
    altered('tegmc', 'tegmc.txt', s => s.replace('BRIEF LEXICAL', 'X')),
    refused('spec', /explanatory section/),
  );
  await assert.rejects(
    altered('tegmc', 'tegmc.txt', s => s.replace('\fV-PMO-3P', 'V-PMO-3P')),
    refused('spec', /declared layout/),
  );
  await assert.rejects(
    altered('tegmc', 'tegmc.txt', s => s.replace('N-DSF\t', 'N-NSM\t')),
    refused('spec', /Duplicate/),
  );
});

test('TFLSJ joins its two files and removes only the inactive link target', async () => {
  const {articles, t} = await indexed('tflsj');
  assert.deepEqual([...articles.keys()].sort(), [
    'strong:G0026',
    'strong:G6000',
  ]);
  const love = articles.get('strong:G0026')!;
  assert.equal(love.gloss, undefined, 'a meaning without its evidence');
  assert.match(String(love.b), /\[<a title=" LXX\.Jer\.2\.2, /);
  assert.doesNotMatch(String(love.b), /javascript/);
  assert.ok(keysOf(t).includes(entryKey('lemma:ἀγάπη')));
  await assert.rejects(
    altered('tflsj', 'tflsj-0-5624.txt', s => s.replace('LSJ Meaning', 'X')),
    refused('spec', /no declared eight-column header/),
  );
});

/** A reference as STEP has it, and repaired: every rule once. */
const REPAIRED = [
  ['“Rh.” 1.256 5th c.BC: Sophocles Tragicus; so', '“Rh.” 1.256 S.; so'],
  ['14.23 4th c.BC: Demosthenes Orator', '14.23 D.'],
  ['p.122 5th c.BC: Bacchylides Lyricus (_plural_)', 'p.122 B. (_plural_)'],
  ['p.15 4th-5th c.BC: Aeschylus Tragicus.', 'p.15 A.'],
  ['30 1st c.AD: Josephus Historicus, etc.', '30 J., etc.'],
  ['(200 2nd c.AD: Apollonius Dyscolus Grammaticus)', '(200 A.D.)'],
  [
    '(13 4th-5th c.BC: Aeschylus Tragicus 4th c.BC: Demosthenes Orator)',
    '(13 A.D.)',
  ],
  ['I.- 5th c.BC: Euripides Tragicus', 'I.-E.'],
  ['2nd c.AD: Athenaeus Epigrammaticus Mech. 3', 'Athenaeus Mechanicus 3'],
  [
    '1st c.BC: Ptolemaeus Epigrammaticus Euerg. 1',
    '2nd c.BC: Ptolemaeus Euergetes II 1',
  ],
  ['1st c.BC(?): Satyrus Epigrammaticus 20', '3rd c.BC: Satyrus Historicus 20'],
  [
    '1st c.AD(?): Heraclitus cited in 5th c.BC: Plato',
    '6th-5th c.BC: Heraclitus Philosophus cited in 5th c.BC: Plato',
  ],
  ['5-6th c.BC: Xenophon Historicus 1', '5th-4th c.BC: Xenophon Historicus 1'],
  ['4-5th c.BC: Aeschylus Tragicus 1', '6th-5th c.BC: Aeschylus Tragicus 1'],
  [
    '3rd c.AD: Democritus Epigrammaticus Alch. p.4',
    'Democritus Alchemista p.4',
  ],
  ['1st c.AD(?): Heraclitus 5', '6th-5th c.BC: Heraclitus Philosophus 5'],
  ['1st c.AD: Heraclitus 5', '6th-5th c.BC: Heraclitus Philosophus 5'],
  [
    '2nd c.AD: Alexander Rhetor Aphr. “in SE” 1',
    '3rd c.AD: Alexander Aphrodisiensis Philosophus “in SE” 1',
  ],
  [
    '2nd c.AD: Alexander Rhetor Trall. 1.15',
    '6th c.AD: Alexander Trallianus Medicus 1.15',
  ],
  [
    '4th c.AD: Metrodorus Epigrammaticus “Herc.” 831',
    '4th-3rd c.BC: Metrodorus Philosophus “Herc.” 831',
  ],
  [
    '1st c.BC: Ptolemaeus Epigrammaticus “Alm.” 1',
    '2nd c.AD: Ptolemaeus Mathematicus “Alm.” 1',
  ],
  [
    '7th c.AD: Hephaestio Grammaticus Astr. 2',
    '4th c.AD: Hephaestio Astrologus 2',
  ],
  ['7th c.AD: Hephaestio Grammaticus 5', '2nd c.AD: Hephaestio Grammaticus 5'],
  [
    '1st c.BC: Zosimus Epigrammaticus Alch. p.1',
    '3rd-4th c.AD: Zosimus Alchemista p.1',
  ],
  ['1st c.BC: Zosimus Epigrammaticus 2.7', '5th c.AD: Zosimus Historicus 2.7'],
  [
    '4th c.BC: Demosthenes Orator Chr.7.1',
    '1st-2nd c.AD: Dio Chrysostomus Sophista 7.1',
  ],
  [
    '5th c.BC: Magnes Comicus Mae., 2nd c.BC',
    'Magnesia on the Maeander, 2nd c.BC',
  ],
  ['5th c.BC: Magnes Comicus Thess.', 'Magnesia in Thessaly'],
  [
    '2nd c.AD: Apollonius Biographus Perg. “Con.” 1',
    '3rd-2nd c.BC: Apollonius Pergaeus Geometra “Con.” 1',
  ],
  [
    '2nd c.AD: Apollonius Biographus Cit. 1',
    '1st c.BC: Apollonius Citiensis Medicus 1',
  ],
  [
    '1st c.BC(?): Satyrus Epigrammaticus “Vit.Eur.” 1',
    '3rd c.BC: Satyrus Historicus “Vit.Eur.” 1',
  ],
  [
    '1st c.BC(?): Maximus Astrologus Tyr. 1.2',
    '2nd c.AD: Maximus Tyrius Sophista 1.2',
  ],
  [
    '7th-6th c.BC: Alcaeus Lyricus Comedy texts 19',
    '5th-4th c.BC: Alcaeus Comicus 19',
  ],
  [
    '2nd c.AD: Phrynichus Atticista Comedy texts 3',
    '5th c.BC: Phrynichus Comicus 3',
  ],
  [
    '6th c.AD: Thomas Epigrammaticus Mag. p.1R.',
    '13th-14th c.AD: Thomas Magister p.1R.',
  ],
  [
    '2nd c.AD: Athenaeus Epigrammaticus 1.2d',
    '2nd-3rd c.AD: Athenaeus Grammaticus 1.2d',
  ],
  [
    '2nd c.AD(?): Pollianus Epigrammaticus 3.86',
    '2nd c.AD: Pollux Grammaticus 3.86',
  ],
  ['4th c.AD: Heniochus Comicus 5', '4th c.BC: Heniochus Comicus 5'],
  ['4th c.AD: Dieuches Medicus', '4th c.BC: Dieuches Medicus'],
  ['5th c.AD: Cypria “fragment” 1', 'Cypria “fragment” 1'],
  [
    '5th c.AD(?): Hesychius Legal icographus',
    '5th c.AD(?): Hesychius Lexicographus',
  ],
];

test('the dates and persons of the references in LSJ are repaired, and the marks with them', () => {
  const mark = (title: string, label: string) =>
    `[<a title=" ${title} ">${label}</a>]`;
  const repaired = (title: string, label: string) =>
    /title=" (.*) ">(.*)<\/a>/
      .exec(repairReferences(mark(title, label)))!
      .slice(1);
  assert.deepEqual(
    repaired('5th-6th c.BC: Plato Philosophus “Sophista” 2', 'Refs 5th c.BC+'),
    ['5th-4th c.BC: Plato Philosophus “Sophista” 2', 'Refs 5th c.BC+'],
  );
  assert.deepEqual(
    repaired('4th-5th c.BC: Aeschylus Tragicus 1', 'LXX+4th c.BC+'),
    ['6th-5th c.BC: Aeschylus Tragicus 1', 'LXX+6th c.BC+'],
  );
  assert.deepEqual(
    repaired(
      '3rd c.AD: Democritus Epigrammaticus 271, 4th c.BC: Aristoteles 1',
      'NT+4th c.BC+',
    ),
    [
      '5th c.BC: Democritus Philosophus 271, 4th c.BC: Aristoteles 1',
      'NT+5th c.BC+',
    ],
  );
  assert.deepEqual(
    repaired('2nd c.AD: Alexander Rhetor 125.7', 'Refs 2nd c.AD+'),
    ['4th c.BC: Alexis Comicus 125.7', 'Refs 4th c.BC+'],
  );
  assert.deepEqual(repaired('5th c.AD: Cypria', 'Refs 5th c.AD+'), [
    'Cyprian dialect',
    'Refs',
  ]);
  for (const [wrong, right] of REPAIRED)
    assert.equal(repairReferences(wrong), right);
  // A namesake who is meant, a span after Christ and a right date stay.
  for (const right of [
    mark('2nd c.AD: Alexander Rhetor “De Figuris” 1.11', 'Refs 2nd c.AD+'),
    mark('5.3 5th c.BC: Sophocles Tragicus “Ajax” 1', 'Refs 5th c.BC+'),
    mark('5.3 5th c.BC: Sophocles Tragicus 471', 'Refs 5th c.BC+'),
    mark('5.3, 5th c.BC: Sophocles Tragicus', 'Refs 5th c.BC+'),
    mark('2nd c.AD: Athenaeus Epigrammaticus)', 'Refs 2nd c.AD+'),
    mark('5th-6th c.AD: Damascius Philosophus 3', 'Refs 5th c.AD+'),
    mark('5th c.BC: Herodotus Historicus 1.96', 'Refs 5th c.BC+'),
  ])
    assert.equal(repairReferences(right), right);
  assert.equal(
    repairReferences('ἀριθμοῦ 5th-6th c.BC: Plato Philosophus'),
    'ἀριθμοῦ 5th-4th c.BC: Plato Philosophus',
    'also outside a mark',
  );
});

test('an article with the text of another word has a note in its place', () => {
  const {adapter} = MODULES.get('tbesg')!;
  const row = (id: string, word: string, body: string) =>
    [id, `${id} =`, id, word, 'x', 'G:N-M', 'gloss', body].join('\t');
  const elements = adapter.read(
    new Map([
      [
        'tbesg.txt',
        new TextEncoder().encode(
          [
            'eStrong\tdStrong\tuStrong\tGreek\tTransliteration\tMorph\tGloss\tAbbott-Smith lexicon (AS), with gaps occationally filled from edited versions of  Middle LSJ',
            row(
              'G3425',
              'μόγις',
              'α<BR />__(b) β<BR />__(with) γ (with) δ (AS)',
            ),
            row('G2449', 'Ἰουδαία', '<b>Judea,</b> the southern part'),
            row('G4571', 'σέ', '<b>αὐτός</b>, he (AS)'),
            row(
              'G1633',
              'ἐκχωρέω',
              '<b>εκ-χύννω </b><BR /> ἐκχέω: Rom.5:5.†<BR /> ἐκ-χωρέω, -ῶ (AS)',
            ),
            row('G3426', 'μόδιος', '<b>μοιχαλίς</b>, an adulteress (AS)'),
          ].join('\n'),
        ),
      ],
    ]),
  );
  const mapped = adapter.map(elements);
  const records = new Map(
    mapped.flatMap(({records}) =>
      records.map(({record}) => [String(record.id), record as Rec] as const),
    ),
  );
  const [scarcely, judea, you, depart, bushel] = [
    'G3425',
    'G2449',
    'G4571',
    'G1633',
    'G3426',
  ].map(id => records.get(`strong:${id}`)!);
  assert.equal(
    scarcely.b,
    'α<BR />__(b) β<BR />__(c) γ (with) δ (AS)',
    'only a list mark is repaired',
  );
  assert.equal(
    judea.b,
    '<BR> § Judea, Judean, "land of the Judahites"',
    'what STEP itself says stays',
  );
  assert.match(String((judea.n as Rec[])[0].b), /another dictionary/);
  assert.match(String((you.n as Rec[])[0].b), /See `strong:G4771`/);
  assert.equal(depart.b, 'ἐκ-χωρέω, -ῶ (AS)');
  assert.equal(depart.n, undefined);
  assert.equal(bushel.b, undefined);
  assert.equal(bushel.h, 'μόδιος');
  const [note] = bushel.n as Rec[];
  assert.equal(note.by, 'CSS');
  assert.match(String(note.b), /another word, μοιχαλίς; .* `tflsj`/);
});

test('a correction recorded on an article that is left out stands after its note', async () => {
  const t = instance();
  const [input] = MODULES.get('tbesg')!.source.inputs;
  const bushel = [
    'G3426',
    'G3426 =',
    'G3426',
    'μόδιος',
    'modios',
    'G:N-M',
    'bucket',
    '<b>μοιχαλίς</b>, an adulteress (AS)',
  ].join('\t');
  const file = text.decode(fixture(FIXTURES['tbesg.txt'])).trimEnd();
  t.web.routes.set(input.url!, () => new Response(`${file}\n${bushel}\n`));
  await t.step('register', 'tbesg', {admission: ADMISSION});
  await t.step('acquire', 'tbesg');
  await t.step('record', 'tbesg', {
    file: 'corrections',
    lines: [
      {
        at: 'strong:G3426',
        field: 'h',
        reads: 'μόδιος',
        note: 'The article is of another word.',
        by: 'CSS-AI',
      },
    ],
  });
  for (const op of ['prepare', 'check', 'index'] as const)
    await t.step(op, 'tbesg');
  const record = [...t.evidence.objects]
    .filter(([key]) => key.startsWith('art/tbesg/'))
    .flatMap(([, bytes]) => readRecords(bytes))
    .find(({record}) => record.id === 'strong:G3426')!.record;
  assert.deepEqual(
    (record.n as Rec[]).map(note => [note.t, note.by]),
    [
      ['ed', 'CSS'],
      ['cor', 'CSS-AI'],
    ],
  );
});

test('a preserved note takes the place of the notes a record may have', () => {
  const record: Rec = {};
  const note = {t: 'cor', by: 'CSS-AI'};
  const keys = (n: unknown[] | undefined, before?: string) =>
    fieldsWithPreserved(
      record,
      [
        ['id', 1],
        ['n', n],
        ['by', 'CSS'],
        ['text', 'B'],
      ],
      new Map([[record, [['n', [note]]]]]),
      before,
    );
  for (const before of [undefined, 'by'])
    for (const n of [undefined, []])
      assert.deepEqual(keys(n, before), [
        ['id', 1],
        ['n', [note]],
        ['by', 'CSS'],
        ['text', 'B'],
      ]);
});

test('BDB keeps the words the UBS dictionary does not cover with their index data, found by both Strong forms', async () => {
  const {articles, t} = await indexed('bdb');
  assert.deepEqual(
    [...articles.keys()],
    [
      'bdb:e.ax.aa',
      'bdb:e.az.aa',
      'bdb:a.dh.aa',
      'bdb:a.cz.aa',
      'bdb:xa.ac.ae',
    ],
    'no word that the UBS dictionary covers',
  );
  assert.deepEqual(
    keysOf(t).filter(key => key.startsWith('strong:')),
    [
      'strong:H0116',
      'strong:H0369',
      'strong:H0408',
      'strong:H1933',
      'strong:H1933A',
      'strong:H1933B',
    ],
  );
  const not = articles.get('bdb:a.dh.aa')!;
  assert.equal(not.status, 'base');
  assert.match(String(not.b), /<pos>adv. of negation<\/pos>/);
  assert.doesNotMatch(String(not.b), /<status|\s\s/);
  assert.equal((not.ix as Rec[])[0].twot, '90');
});

test('BDB refuses an unknown layout, a dangling index entry and a changed record', async () => {
  const input = 'brown-driver-briggs.xml';
  await assert.rejects(
    altered('bdb', input, s => s.replace('cite="full" mod', 'cite="full" x')),
    refused('spec', /declared layout/),
  );
  await assert.rejects(
    altered('bdb', input, s => s.replace('</section>', 'text</section>')),
    refused('spec', /not the declared XML/),
  );
  await assert.rejects(
    altered('bdb', 'lexical-index.xml', s => s.replace('b.cw.ac', 'b.cw.zz')),
    refused('spec', /unknown BDB entry/),
  );
  assert.match(
    await changed('bdb', 'a', rows => {
      (rows[0].ix as Rec[])[0].twot = '1';
    }),
    /^ix: /,
  );
});

/** What the check says of a stored object after a change to its records. */
async function changed(
  id: string,
  part: string,
  change: (rows: Rec[]) => void,
) {
  const {t} = await indexed(id);
  const {adapter, source} = MODULES.get(id)!;
  const elements = adapter.read(
    new Map(source.inputs.map(({name}) => [name, fixture(FIXTURES[name])])),
  );
  const stored = new Map(
    [...t.evidence.objects]
      .filter(([key]) => key.startsWith(`art/${id}/`))
      .map(([key, bytes]) => [key, readRecords(bytes).map(r => r.record)]),
  );
  assert.deepEqual(adapter.check(elements, stored), []);
  change(stored.get(`art/${id}/${part}.ndjson`)!);
  const [item] = adapter.check(elements, stored);
  return item.detail!;
}

test('the UBS Hebrew dictionary gives each meaning with its verses, and no notes', async () => {
  const {articles, t} = await indexed('ubs-hebrew');
  assert.equal(articles.size, 10);
  const create = articles.get('note:ubs-hebrew/001155')!;
  assert.deepEqual(create.k, ['strong:H1254', 'lemma:ברא']);
  const [first] = create.forms as Rec[];
  assert.deepEqual(first.rel, ['בְּרִיאָה']);
  const [exist, happen] = first.sn as Rec[];
  assert.deepEqual(exist.g, ['to create']);
  assert.match(String(exist.d), /^= causative action by which a deity/);
  // Several words of one verse name it once; the numbering is the Hebrew one.
  assert.equal((exist.r as string[])[0], 'Gen.1.1,21,27;2.3,4;5.1,2;6.7');
  assert.equal(
    (exist.r as string[])[2],
    'Ps.51.12;89.13,48;102.19;104.30;148.5',
  );
  assert.deepEqual(happen.dom, ['Happen < Exist']);
  // Hebrew and Aramaic numbers alike; a code of two numbers is no key.
  assert.deepEqual(
    (articles.get('note:ubs-hebrew/002047')!.k as string[]).slice(0, 2),
    ['strong:H2216', 'strong:H2217'],
  );
  assert.ok(
    (articles.get('note:ubs-hebrew/000384')!.k as string[]).every(k =>
      k.startsWith('lemma:'),
    ),
  );
  assert.ok(keysOf(t).includes(entryKey('lemma:רֵאשִׁית')));
  // An entry without meanings stays, and italics keep their words.
  assert.deepEqual(
    (articles.get('note:ubs-hebrew/000120')!.forms as Rec[]).flatMap(
      form => form.sn ?? [],
    ),
    [],
  );
  const [algum] = articles.get('note:ubs-hebrew/000387')!.forms as Rec[];
  assert.match(
    String((algum.sn as Rec[])[0].d),
    /similar to cedar; ◄ Juniperus phoenicea excelsa, found/,
  );
  // Links and codes inside a definition become words and verses.
  for (const article of articles.values())
    assert.doesNotMatch(JSON.stringify(article), /\{[A-Z]:|<SDBH|\d{14}|\|/);
});

test('the UBS Hebrew dictionary refuses another layout and a changed verse', async () => {
  const input = 'ubs-hebrew.json';
  for (const [from, to, message] of [
    ['00100100100006', '0010010010006', /Reference outside/],
    ['"LanguageCode": "en"', '"LanguageCode": "fr"', /declared layout/],
    ['= causative', '{X:1} causative', /Definition outside/],
    ['= causative', '= |x causative', /Definition outside/],
    ['[', '[[', /not the declared JSON/],
  ] as const)
    await assert.rejects(
      altered('ubs-hebrew', input, s => s.replace(from, to)),
      refused('spec', message),
    );
  assert.match(
    await changed('ubs-hebrew', '01', rows => {
      const [form] = rows.find(({h}) => h === 'ברא')!.forms as Rec[];
      (form.sn as Rec[])[0].r = ['Gen.1.2'];
    }),
    /verses of meaning 1 differ/,
  );
  for (const wording of [{d: '= another'}, {g: ['to make']}])
    assert.match(
      await changed('ubs-hebrew', '01', rows => {
        const [form] = rows.find(({h}) => h === 'ברא')!.forms as Rec[];
        Object.assign((form.sn as Rec[])[0], wording);
      }),
      /wording of meaning 1 differs/,
    );
});

const NAMES = new Map([
  ['hebrew-strong.xml', 'hebrew-strong-excerpt.xml'],
  ['lexical-index.xml', 'names-index-excerpt.xml'],
  ['tahot-gen-deu.txt', 'names-tahot-excerpt.txt'],
  ['tbesg.txt', 'names-tbesg-excerpt.txt'],
]);

const {adapter: nameOrigins} = MODULES.get('name-origins')!;
const nameInputs = (
  change: (name: string, text: string) => string = (_, x) => x,
) =>
  new Map(
    [...NAMES].map(([name, file]) => [
      name,
      new TextEncoder().encode(change(name, text.decode(fixture(file)))),
    ]),
  );

test('a name comes with the words it is built from and the verse where the text gives it', async () => {
  const elements = nameOrigins.read(nameInputs());
  const objects = nameOrigins.map(elements);
  const names = new Map(
    objects.flatMap(({records}) => records).map(r => [r.record.id, r.record]),
  );
  // Neither a word that is no name nor what Strong says a name means is kept.
  assert.deepEqual(
    [...names.keys()],
    [
      'strong:H2332',
      'strong:H3478',
      'strong:H3315',
      'strong:H4872',
      'strong:H0048',
      'strong:H0087',
      'strong:H7014',
    ],
  );
  // Said at a birth, and played on beside the name.
  assert.deepEqual(names.get('strong:H7014')!.at, ['heb-mt:Gen.4.1']);
  assert.deepEqual(names.get('strong:H3315')!.at, ['heb-mt:Gen.9.27']);
  const abram = names.get('strong:H0087')!;
  assert.deepEqual(abram.at, ['heb-mt:Gen.17.5']);
  // Built from the name Abiram, it has the words of that name.
  assert.deepEqual(
    (abram.of as Rec[]).map(({k}) => k),
    ['strong:H0001', 'strong:H7311'],
  );
  const plain = (value: unknown) =>
    JSON.parse(JSON.stringify(value).normalize('NFC')) as unknown;
  const israel = {
    id: 'strong:H3478',
    k: ['strong:G2474'],
    h: 'יִשְׂרָאֵל',
    by: 'CSS',
    of: [
      {
        k: 'strong:H8280',
        w: 'שָׂרָה',
      },
      {
        k: 'strong:H0410',
        w: 'אֵל',
      },
    ],
    at: ['heb-mt:Gen.32.29'],
  };
  assert.deepEqual(plain(names.get('strong:H3478')), plain(israel));
  assert.deepEqual(names.get('strong:H4872')!.at, ['heb-mt:Exod.2.10']);
  assert.deepEqual(names.get('strong:H2332')!.at, ['heb-mt:Gen.3.20']);
  assert.doesNotMatch(JSON.stringify([...names.values()]), /rule as God/);
  // The name of verse 27 is asked for there and not given.
  assert.ok(!JSON.stringify([...names.values()]).includes('Gen.32.28'));
});

test('a plain noun marked as a name counts only when a verse explains it', () => {
  const ids = (pos: string, verse: boolean) =>
    nameOrigins
      .map(
        nameOrigins.read(
          nameInputs((name, x) => {
            if (name === 'hebrew-strong.xml')
              return x.replace(
                /(<entry id="H7014">.*?pos=")[^"]*/s,
                `$1${pos}`,
              );
            return name === 'tahot-gen-deu.txt' && !verse
              ? x
                  .replaceAll('Gen.4.1#', 'Gen.4.99#')
                  .replaceAll('H7069', 'H0001')
              : x;
          }),
        ),
      )
      .flatMap(({records}) => records.map(({record}) => record.id));
  assert.ok(ids('n-m', true).includes('strong:H7014'));
  assert.ok(!ids('n-m', false).includes('strong:H7014'));
  assert.ok(!ids('a', true).includes('strong:H7014'));
  // By number, also without the mark.
  const unmarked = nameOrigins.read(
    nameInputs((_, x) =>
      x
        .replaceAll('H7014', 'H6230')
        .replace(
          /(id="H6230">\s*<w pos=")[^"]*("[^>]*) xml:lang="[^"]*"/,
          '$1n-m$2 xml:lang="heb"',
        ),
    ),
  );
  assert.ok(
    nameOrigins
      .map(unmarked)
      .some(({records}) =>
        records.some(({record}) => record.id === 'strong:H6230'),
      ),
  );
});

test('names read back from storage agree with the source, and another layout is refused', () => {
  const elements = nameOrigins.read(nameInputs());
  const objects = nameOrigins.map(elements);
  // As they are read back from storage, which orders the fields itself.
  const stored = new Map(
    objects.map(({key, records}) => [
      key,
      readRecords(serializeObject(records)).map(({record}) => record),
    ]),
  );
  assert.deepEqual(nameOrigins.check(elements, stored), []);
  [...stored.values()].flat().find(({id}) => id === 'strong:H3478')!.at = [
    'heb-mt:Gen.1.1',
  ];
  assert.match(nameOrigins.check(elements, stored)[0].detail!, /^at: /);
  assert.throws(
    () =>
      nameOrigins.read(
        nameInputs((name, x) =>
          name === 'hebrew-strong.xml'
            ? x.replace('id="H8280"', 'id="8280"')
            : x,
        ),
      ),
    refused('spec', /not the declared XML/),
  );
});

test('TIPNR gives each individual its numbers, names, relations and complete references', async () => {
  const {articles, t} = await indexed('tipnr');
  assert.deepEqual(
    [...articles.values()].map(({h}) => String(h).split('@')[0]),
    [
      'Abijah',
      'Unnamed#1',
      'Asher',
      'father_of_Lazarus',
      'Damascus',
      'Beth-gader',
      'Purim',
    ],
  );
  const abijah = articles.get('strong:H0029L')!;
  assert.deepEqual(abijah.k, ['strong:G0007H', 'subj:abijah', 'subj:abia']);
  const damascus = articles.get('strong:H1834')!;
  assert.equal(damascus.map, '33.519299,36.31344999999999');
  const [named] = damascus.forms as Rec[];
  assert.match(
    String(named.refs),
    /^Gen\.14\.15; 15\.2; 2Sa\.8\.5,6; 1Ki\.11\.24a,24b;/,
  );
  const asher = articles.get('strong:H0836')!.forms as Rec[];
  assert.equal(asher[2].name, 'pine(?)');
  assert.equal(articles.get('strong:H1013')!.map, undefined);
  assert.equal(articles.get('strong:H1013')!.founder, 'Hareph@1Ch.2.51 +');
  assert.ok(keysOf(t).includes('subj:father of lazarus'));
});

test('TIPNR gives a role without the period and no description of a being', async () => {
  const abijah = async (desc: string, type = 'Male') => {
    const {articles} = await altered('tipnr', 'tipnr.txt', s =>
      s.replace(/^(Abijah@[^\t]*\t)[^\t]*(.*)Male/m, `$1${desc}$2${type}`),
    );
    return articles.get('strong:H0029L')!;
  };
  const at = 'living at the time of Divided Monarchy';
  assert.equal((await abijah(`High Priest ${at}`)).desc, 'High Priest');
  assert.equal((await abijah(`Man ${at}`)).desc, undefined);
  assert.equal(
    (await abijah('People living in Parthia')).desc,
    'People living in Parthia',
  );
  const being = await abijah('An angel', 'Supernatural');
  assert.deepEqual([being.desc, being.brief], [undefined, undefined]);
});

test('TIPNR sets a name apart whose bearer is a matter of interpretation', async () => {
  const {articles} = await altered('tipnr', 'tipnr.txt', s =>
    s.replaceAll('H0836', 'G2424G').replaceAll('H0843', 'H6005'),
  );
  const apart = articles.get('strong:H6005')!;
  assert.deepEqual(apart.k, ['subj:immanuel']);
  assert.match(JSON.stringify(apart.forms), /H6005/);
  assert.equal(apart.parents, undefined);
  assert.doesNotMatch(JSON.stringify(articles.get('strong:G2424G')), /H6005/);
});

test('TIPNR loses what the records have wrong', async () => {
  const change = async (from: string, to: string) =>
    (await altered('tipnr', 'tipnr.txt', s => s.replaceAll(from, to))).articles;
  const place = (await change('H1834', 'H1463H')).get('strong:H1463H')!;
  assert.deepEqual([place.type, place.map], [undefined, undefined]);
  assert.ok(place.forms);
  const {articles} = await altered('tipnr', 'tipnr.txt', s =>
    s.replaceAll('H0836', 'H7854').replaceAll('H0843', 'H1100G'),
  );
  const named = articles.get('strong:H7854')!;
  assert.doesNotMatch(JSON.stringify(named), /H1100/);
  assert.match(JSON.stringify(named.forms), /G0768/);
});

test('TIPNR keys a plain number only where the texts use it for the name', async () => {
  // Abijah keeps only the lettered H0029L above; a listed number gets both.
  const {articles} = await altered('tipnr', 'tipnr.txt', s =>
    s.replaceAll('H0029', 'H3876'),
  );
  assert.ok(
    (articles.get('strong:H3876L')!.k as string[]).includes('strong:H3876'),
  );
});

test('TIPNR links to a passage only the people without a word there, and omits the AI prose', async () => {
  const {articles} = await indexed('tipnr');
  const linked = [...articles.values()].filter(({p}) => p);
  assert.deepEqual(
    linked.map(({id, p}) => [id, (p as Rec[])[0].n]),
    [
      ['note:Unnamed#1@1Ki.2.27', '1Kgs.2.27'],
      ['strong:G2976I', 'Luke.10.39'],
    ],
  );
  const input = text.decode(fixture('tipnr-excerpt.txt'));
  const stored = JSON.stringify([...articles.values()]);
  for (const [, prose] of input.matchAll(/@(?:Brief|Short|Article)= *(\S.*)/g))
    assert.ok(!stored.includes(prose.trim()), prose);
  assert.doesNotMatch(stored, /EXCLUDED|@Brief/);
  assert.equal(articles.get('strong:H0836')!.brief, 'Son of Israel');
  /* A role stays; the period, the summary and what a being is do not. */
  for (const record of articles.values()) {
    assert.equal(record.b, undefined);
    assert.doesNotMatch(String(record.desc), /living|the time of|^(Wom|M)an$/);
  }
  await assert.rejects(
    altered('tipnr', 'tipnr.txt', s =>
      s.replace('of a feastival\t', 'of a feastival\tunexpected'),
    ),
    refused('spec', /column the section does not use/),
  );
  await assert.rejects(
    altered('tipnr', 'tipnr.txt', s =>
      s.replace(/(palopenmaps\.org\/view\/9999\/@)0?\t/, '$11.5,2.5\t'),
    ),
    refused('spec', /column the section does not use/),
  );
  await assert.rejects(
    altered('tipnr', 'tipnr.txt', s => s.replace('Gen.15.2;', 'Gex.15.2;')),
    refused('spec', /Reference outside/),
  );
  await assert.rejects(
    altered('tipnr', 'tipnr.txt', s => s.replace('EXCLUDED to', 'X')),
    refused('spec', /not the declared TIPNR/),
  );
});

test('Translation Words lead from Strong numbers and terms to linked articles', async () => {
  const {articles, t} = await indexed('uw-tw');
  assert.deepEqual(
    [...articles.keys()],
    ['note:kt/covenant', 'note:names/aaron', 'note:names/bethel'],
  );
  assert.deepEqual(
    keysOf(t).filter(key => /G0802|H0175|subj/.test(key)),
    [
      'strong:G0802',
      'strong:H0175',
      'subj:aaron',
      'subj:bethel',
      'subj:covenant',
    ],
  );
  const covenant = articles.get('note:kt/covenant')!;
  assert.match(
    String(covenant.b),
    /\(See also: covenant \[\[note:kt\/covenant\]\], /,
  );
  assert.match(String(covenant.b), /\]\(\.\.\/kt\/promise\.md\)/);
  assert.doesNotMatch(String(covenant.b), /Bible stories|Word Data/);
  assert.deepEqual((covenant.refs as Rec[])[3], {
    s: 'Exodus 34:10-11',
    n: ['Exod.34.10', 'Exod.34.11'],
  });
  // The provider's link has an unknown book code: only its text is kept.
  const bethel = articles.get('note:names/bethel')!.refs as Rec[];
  assert.deepEqual(
    bethel.filter(({n}) => !n),
    [{s: '1 Kings 12:29-33'}],
  );
});

test('Translation Words check compares links and references with the supplied lines', () => {
  const {adapter, source} = MODULES.get('uw-tw')!;
  const [{name}] = source.inputs;
  const elements = adapter.read(new Map([[name, fixture(FIXTURES[name])]]));
  const stored = () =>
    new Map(
      adapter
        .map(elements)
        .map(({key, records}) => [
          key,
          structuredClone(records.map(({record}) => record)),
        ]),
    );
  assert.deepEqual(adapter.check(elements, stored()), []);
  const differs = (change: (record: Rec) => void) => {
    const records = stored();
    change(records.get('art/uw-tw/kt.ndjson')![0]);
    return adapter.check(elements, records)[0]?.detail;
  };
  assert.match(
    differs(r => ((r.refs as Rec[])[0].n = 'Gen.9.13'))!,
    /^refs/,
  );
  assert.match(
    differs(r => delete (r.refs as Rec[])[0].n)!,
    /^refs/,
  );
  assert.match(
    differs(r => (r.b = String(r.b).replace('note:kt/cov', 'note:kt/con')))!,
    /^b/,
  );
});
