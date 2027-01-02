/** `study` (Study MCP §2.13): what each step brings, its arguments and answers, and its continuation. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  type Kind,
  SOURCE_USES,
  STEPS,
  type Step,
  markOf,
  questions,
  questionsIn,
} from '../src/guidance.ts';
import {
  isContent,
  inShort,
  merged,
  outline,
  readingText,
  repeated,
  wordingOf,
  type Hit,
} from '../src/ops/study-words.ts';
import {GUIDANCE, beforeFor, collection, type Json} from './harness.ts';
import {longestRun} from '../src/ops/links.ts';
import {crossChapters, echoesOf, inWording} from '../src/ops/study.ts';

const c = await collection();
const ask = async (
  kind: Kind,
  step: Step,
  args: object,
  bounds: object = {},
) => {
  const result = await c.call(
    'study',
    {kind, step, ...args, ...(await beforeFor({kind, ...args}, step))},
    bounds,
  );
  assert.ok(!result.error, result.text);
  return result.body;
};
const refused = async (args: object, bounds: object = {}) => {
  const {body, error} = await c.call('study', args, bounds);
  assert.ok(error, JSON.stringify(body));
  assert.equal(body.error.code, 'invalid_input');
  return body.error.message as string;
};
const records = (group: Json, src: string) =>
  group.passages.flatMap((p: Json) =>
    (p.texts ?? [])
      .filter((t: Json) => t.src === src)
      .flatMap((t: Json) => (t.records ?? []).map((r: Json) => r.r)),
  );

test('an article in short keeps its note, also without a text', () => {
  const n = [{t: 'ed', b: 'It is left out.', by: 'CSS'}];
  assert.deepEqual(
    inShort()({id: 'strong:G3426', h: 'μόδιος', n}, {id: 'tbesg'} as never),
    {id: 'strong:G3426', h: 'μόδιος', n},
  );
});

test('text: the verses with their analysis, grammar, quotations with their wording, forms and words', async () => {
  const body = await ask('translation', 'text', {refs: ['John.1.1']});
  assert.deepEqual(body.contents, [
    'text',
    'clauses',
    'quotes',
    'quoted',
    'allusions',
    'forms',
    'words',
    'repeated',
  ]);
  assert.deepEqual(body.repeated.find((w: Json) => w.k === 'strong:G3056').at, [
    'John.1.1',
    'John.1.1',
    'John.1.1',
  ]);
  assert.equal(Object.keys(body).at(-1), 'then', 'what comes next is last');
  assert.deepEqual(records(body.text, 'tagnt'), ['John.1.1']);
  assert.ok(body.text.passages[0].texts[0].records[0].w[0][3], 'with analysis');
  const [{rec}] = body.clauses.links;
  assert.deepEqual(Object.keys(rec), ['id', 'frame', 'subj', 'b', 'by']);
  assert.deepEqual(
    body.quotes.map(({id, ev, by, a, t}: Json) => [id, ev, by, a, t]),
    [
      [
        'John.1.1~Gen.1.1~CSS',
        [['John.1.1', 'Gen.1.1', 'ἐν ἀρχή']],
        'CSS',
        undefined,
        undefined,
      ],
    ],
    'a quotation with the words both share; its id names both passages',
  );
  assert.deepEqual(records(body.quoted, 'tahot'), ['Gen.1.1']);
  assert.equal(body.quoted.view, 'all', 'the quoted passage in wording');
  assert.deepEqual(body.allusions, [
    {
      src: ['quotations'],
      by: ['CSS'],
      p: [
        ['John.1.1', 'Gen.4.8', 'λόγος'],
        ['John.1.1', 'Gen.31.55'],
      ],
    },
  ]);
  assert.match(body.forms['morph-grk:N-DSF'], /Noun/i);
  const {h, n} = body.forms['morph-grk:PREP'];
  assert.deepEqual(
    [h, n.map((note: Json) => [note.t, note.f, note.x])],
    ['Preposition', [['cor', 'h', 'Synthetic name']]],
    'a corrected name keeps its note',
  );
  const words = body.words.map((w: Json) => w.k);
  assert.ok(words.includes('strong:G0746'));
  assert.ok(!words.includes('strong:G3588'), 'no article for the article');
  for (const src of [...body.words, ...body.allusions].flatMap(x => x.src))
    assert.ok(body.src[src].credit, `${src} has its credit`);
  // An Old Testament passage brings the aligned Septuagint and who quotes it.
  const old = await ask('translation', 'text', {refs: ['Gen.1.1']});
  assert.deepEqual(records(old.text, 'tahot'), ['Gen.1.1']);
  assert.deepEqual(old.text.passages[0].none, ['rahlfs']);
  assert.deepEqual(records(old.quoted, 'tagnt'), ['John.1.1']);
});

test('text: only what differs from the Septuagint, a stretch that one text lacks in one pair', async () => {
  const old = await ask('translation', 'text', {refs: ['Gen.1.1']});
  const [{rec: marked}] = old.differences.links;
  assert.deepEqual(Object.keys(marked), ['id', 'ev', 'by']);
  assert.deepEqual(
    marked.ev,
    [
      ['--+', 'τὸ'],
      ['ו/שׁבתי =ו/שׁבת/י =v', 'καὶ τὸ κατοικεῖν με'],
      ['ה/ארץ', '---'],
      ['רב =@ריב', 'διακρίνει'],
      ['ו/מלך אב', '---'],
      ['אם', '--- ?'],
      ['ה/ארץ', '---'],
      ['אם', '---'],
      ['--+', 'καὶ εἶπεν'],
      ['מלכ/א ,,a ענה ,,a', "--- ''"],
      ['אב =אם', '---'],
      ['מלך', '---'],
      ['שׁבר =%vap <q1a>', 'συνετρίβησαν'],
      ['מ/אישׁ <sp>', 'ἐκ τοῦ ἀνδρὸς αὐτῆς'],
      ['ישׁוב =%vap .m', 'ἀποδοθήσεται'],
      ['תכן =%vpa @כון', 'ἑτοιμάζων'],
      ['שׁלשׁים =+', 'ἑκατὸν'],
      ['טוב', 'καλός {later}'],
    ],
    'only what differs, and what one text lacks in one pair',
  );
});

test('setting: each literary unit once and in wording, names and things', async () => {
  const body = await ask('translation', 'setting', {
    refs: ['Gen.1.1', 'Gen.31.55', 'heb-mt:Gen.1.1'],
  });
  assert.deepEqual(body.contents, ['sections', 'names', 'things']);
  assert.deepEqual(
    body.sections.passages.map((p: Json) => p.ref),
    ['heb-mt:Gen.1.1', 'heb-mt:Gen.32.1'],
  );
  assert.equal(body.sections.units['heb-mt-1:Gen.1.1'].name, 'Creation');
  assert.equal(body.sections.view, 'all');
  const [first, second] = body.sections.passages;
  assert.ok(!('records' in first.texts[0]), 'the passage stands in `text`');
  assert.deepEqual(
    second.texts[0].records.map((r: Json) => r.r),
    ['Gen.32.2'],
    'only what surrounds it',
  );
  assert.deepEqual(body.things.links[0].rec, {
    id: 'note:ubs-realia/sky',
    h: 'Sky',
  });
});

test('meaning: the words whole, every use, and the verses of the chosen books in wording', async () => {
  const refs = ['John.1.1'];
  const words = ['strong:G0746'];
  const body = await ask('translation', 'meaning', {refs, words});
  assert.equal(body.entries[0].k, 'strong:G0746');
  assert.doesNotMatch(body.entries[0].a[0].b, /<[A-Za-z/]/, 'reading text');
  assert.deepEqual(body.uses, [
    {key: 'strong:G0746', src: 'tagnt', p: [['John.1', [['1', 1]]]]},
  ]);
  assert.deepEqual(records(body.wording, 'tagnt'), ['John.1.1']);
  const mark = await ask('translation', 'meaning', {
    refs,
    words,
    books: ['Mark'],
  });
  assert.deepEqual(mark.missing, [['strong:G0746', 'no use in these books']]);
  assert.equal(mark.wording, undefined);
  // Without words a translation goes on.
  const plain = await ask('translation', 'meaning', {refs});
  assert.deepEqual(Object.keys(plain), ['then']);
});

test('word: every lexicon, its passage and unit, and its use in both Testaments', async () => {
  const text = await ask('word', 'text', {
    words: ['strong:H1254A'],
    refs: ['Gen.1.1'],
  });
  assert.deepEqual(text.contents, ['entries', 'family', 'text', 'sections']);
  const [create] = text.entries;
  assert.equal(create.src, 'ubs-hebrew');
  assert.deepEqual(create.a[0].forms[0].sn[1].r[0], 'Exod.34.10', 'whole');
  assert.deepEqual(records(text.text, 'tahot'), ['Gen.1.1']);
  assert.equal(text.sections.units['heb-mt-1:Gen.1.1'].name, 'Creation');
  const alone = await ask('word', 'text', {words: ['strong:H1254A']});
  assert.deepEqual(alone.contents, ['entries', 'family']);
  const use = await ask('word', 'meaning', {
    words: ['strong:H7225G', 'lemma:ἀρχή'],
    books: ['Gen'],
  });
  assert.deepEqual(
    use.uses.map((u: Json) => [u.key, u.src]),
    [
      ['strong:H7225G', 'tahot'],
      ['lemma:ἀρχή', 'rahlfs'],
    ],
  );
  assert.equal(use.aligned.links.length, 1, 'how the Septuagint renders it');
});

/** The values of one group over all responses of a step. */
const all = async (kind: Kind, step: Step, args: object, group: string) =>
  (
    await c.follow('study', {
      kind,
      step,
      ...args,
      ...(await beforeFor({kind, ...args}, step)),
    })
  ).flatMap(body => body[group] ?? []);
const reasons = (body: Json, reason: string) =>
  (body.missing ?? [])
    .filter((m: Json) => m[1] === reason)
    .map((m: Json) => m[0]);

test('every content word and form of the verses is given or named as missing', async () => {
  // Read by hand from the excerpts: ἐν ἀρχή εἰμί λόγος πρός θεός; ב ראשית ברא אלהים את שמים ו ארץ.
  for (const [ref, words, forms] of [
    [
      'John.1.1',
      ['G1722', 'G0746', 'G1510', 'G3056', 'G4314', 'G2316'],
      'PREP N-DSF V-IAI-3S T-NSM N-NSM CONJ T-ASM N-ASM-T N-NSM-T',
    ],
    [
      'Gen.1.1',
      ['H7225', 'H1254', 'H0430G', 'H8064', 'H0776G'],
      'HR HNcfsa HVqp3ms HNcmpa HTo HTd HC',
    ],
    ['lxx:Sir.1.1-4', ['G4678', 'G3056', 'G2936'], 'N-NSF N-NSM V-AAI3S'],
  ] as const) {
    const body = await ask('translation', 'text', {refs: [ref]});
    const given = (body.words ?? []).map((w: Json) => w.k);
    const without = reasons(body, 'no article');
    assert.ok(given.length && without.length, ref);
    assert.deepEqual(
      [...given, ...without].sort(),
      words.map(word => `strong:${word}`).sort(),
      ref,
    );
    const ns = ref === 'Gen.1.1' ? 'morph-heb:' : 'morph-grk:';
    assert.deepEqual(
      [...Object.keys(body.forms), ...reasons(body, 'no name')].sort(),
      forms
        .split(' ')
        .map(code => ns + code)
        .sort(),
      ref,
    );
  }
});

test('the grammar record keeps every participant and subject as stored', async () => {
  const {body} = await c.call('links', {
    ref: 'John.1.1',
    sources: ['macula-greek'],
  });
  const stored = body.links[0].rec;
  const text = await ask('translation', 'text', {refs: ['John.1.1']});
  const {frame, subj, b} = text.clauses.links[0].rec;
  assert.deepEqual(
    {frame, subj, b},
    {frame: stored.frame, subj: stored.subj, b: stored.b},
  );
  assert.deepEqual(frame, [['ἦν 1:1!3', {A0: ['λόγος 1:1!5']}]]);
});

test('a relation recorded in the numbering of the text is found from its reader verse', async () => {
  const body = await ask('translation', 'text', {refs: ['Gen.31.55']});
  assert.deepEqual(body.allusions, [
    {
      src: ['quotations'],
      by: ['CSS'],
      p: [
        ['Gen.31.55', 'John.1.1'],
        ['Gen.31.55', 'Mark.12.14'],
      ],
    },
  ]);
  const other = await ask('translation', 'text', {refs: ['Mark.12.14']});
  assert.deepEqual(
    other.allusions.map((a: Json) => a.p),
    [[['Mark.12.14', 'Gen.31.55']]],
  );
});

test('verses without a reader verse are read in every step', async () => {
  const refs = ['lxx:Sir.1.1-4'];
  const {text} = await ask('translation', 'text', {refs});
  assert.deepEqual(records(text, 'rahlfs'), [
    'Sir.1.1',
    'Sir.1.2',
    'Sir.1.3',
    'Sir.1.4',
  ]);
  const {sections, then} = await ask('translation', 'setting', {refs});
  assert.ok(sections.passages[0].texts[0].req, 'where the verses belong');
  assert.ok(!('records' in sections.passages[0].texts[0]), 'not once more');
  assert.doesNotMatch(then, /Nothing was found/);
  // The word is searched in the Septuagint, the only text of the book.
  const body = await ask('translation', 'meaning', {
    refs,
    words: ['strong:G3056'],
  });
  const own = body.uses.find((use: Json) => use.src === 'rahlfs');
  assert.deepEqual(own.p, [
    [
      'Sir.1',
      [
        ['2', 0],
        ['3', 0],
      ],
    ],
  ]);
  assert.deepEqual(records(body.wording, 'rahlfs'), ['Sir.1.2', 'Sir.1.3']);
  // A book outside the reader's Bible.
  const psalm = await ask('translation', 'text', {refs: ['lxx:PssSol.17']});
  assert.deepEqual(records(psalm.text, 'rahlfs'), [
    'PssSol.17.1',
    'PssSol.17.2',
  ]);
});

test('a name comes with what both dictionaries say of it', async () => {
  const other = await collection();
  // As if the older dictionary had the name, because the other is about a namesake.
  other.t.saids.db.exec(
    "INSERT INTO entry SELECT source_no, 'strong:H7014', pg, np, v FROM entry WHERE k = 'strong:H0408' AND source_no = (SELECT source_no FROM source WHERE id = 'bdb')",
  );
  const study = {kind: 'translation' as const, refs: ['Gen.4.8']};
  const responses = await other.follow('study', {
    ...study,
    step: 'setting',
    ...(await beforeFor(study, 'setting')),
  });
  const [name] = responses.flatMap(r => r.names ?? []);
  assert.equal(name.k, 'strong:H7014B');
  assert.match(
    name.b,
    /adv\. of negation[^]*\n\n[^]*Cain: = man; .*son of Adam and Eve/m,
  );
  assert.deepEqual(
    [name.of, name.at],
    [[{k: 'strong:H7069', w: 'קָנָה'}], ['heb-mt:Gen.4.1']],
    'what it is built from, and where the text explains it',
  );
  for (const id of ['bdb', 'ubs-hebrew', 'name-origins'])
    assert.ok(
      responses.some(r => r.src?.[id]?.credit),
      id,
    );
  // The same in small responses, each continued.
  const parts = await other.follow(
    'study',
    {...study, step: 'setting', ...(await beforeFor(study, 'setting'))},
    {MAX_RESULT_BYTES: 7300, MIN_SLICE_BYTES: 400},
  );
  assert.deepEqual(
    parts.flatMap(r => r.names ?? []),
    responses.flatMap(r => r.names ?? []),
  );
});

test('the step text counts the verses of a Hebrew meaning and names those of the passage; meaning gives them all', async () => {
  const refs = ['Gen.1.1'];
  const words = ['strong:H1254A'];
  const text = await ask('translation', 'text', {refs});
  const [create] = text.words.filter((w: Json) => w.k === 'strong:H1254');
  const [exist, happen] = create.a[0].forms[0].sn;
  assert.deepEqual(
    [exist.n, exist.here, exist.r],
    [35, ['Gen.1.1'], undefined],
  );
  assert.deepEqual([happen.n, happen.here], [7, undefined]);
  assert.ok(
    exist.d && happen.g && !happen.d,
    'described only where it bears on the passage',
  );
  const body = await ask('translation', 'meaning', {refs, words});
  assert.equal(body.entries[0].a[0].forms[0].sn[0].r[0].slice(0, 7), 'Gen.1.1');
  assert.ok(body.uses.length);
  const [none] = text.missing.find(
    ([key, reason]: string[]) =>
      reason === 'no article' && key.startsWith('strong:H'),
  );
  const without = await ask('translation', 'meaning', {refs, words: [none]});
  assert.deepEqual(without.missing[0], [none, 'no article']);
});

test('a Hebrew word that the dictionary does not cover has the older article, beside one about another word', async () => {
  const body = await ask('word', 'text', {
    words: [
      'strong:H0408',
      'strong:H1254A',
      'strong:H1933A',
      'strong:H0369',
      'strong:H0116',
      'lemma:אין',
      'strong:H9999',
    ],
  });
  assert.deepEqual(
    body.entries.map((e: Json) => [e.k, e.src]),
    [
      ['strong:H0408', 'bdb'],
      ['strong:H1254', 'ubs-hebrew'],
      ['strong:H1933A', 'bdb'],
      ['strong:H0369', 'bdb'],
      ['strong:H0369', 'ubs-hebrew'],
      ['strong:H0116', 'bdb'],
      ['strong:H0116', 'ubs-hebrew'],
      ['lemma:אין', 'bdb'],
      ['lemma:אין', 'ubs-hebrew'],
    ],
  );
  assert.match(JSON.stringify(body.entries[3]), /particle of negation/);
  assert.deepEqual(body.missing, [['strong:H9999', 'no article']]);
});

test('names and the relatives of a word, each once', async () => {
  const names = await all(
    'translation',
    'setting',
    {refs: ['Gen.4.8']},
    'names',
  );
  assert.deepEqual(
    names.map((n: Json) => n.k),
    ['strong:H7014B'],
  );
  assert.deepEqual(
    names[0].t.map((t: string) => t.replace(/[^א-ת]/g, '')),
    ['קין', 'קין'],
    'with its wordings in the verse',
  );
  // Its article names the verb, and the verb another word; a word of like letters stays out.
  const family = await all('word', 'text', {words: ['strong:H1278']}, 'family');
  assert.deepEqual(
    family.map((f: Json) => [f.id, f.g[0]]),
    [
      ['note:ubs-hebrew/001155', 'to create'],
      ['note:ubs-hebrew/001177', 'fat'],
    ],
  );
});

test('uses are found under every sense letter, and what is missing is said for each word', async () => {
  const words = ['strong:H1254A', 'strong:H1254B'];
  const body = await ask('word', 'meaning', {words, books: ['Gen']});
  assert.deepEqual(
    body.uses.map((u: Json) => [u.key, u.p]),
    [
      ['strong:H1254A', [['Gen.1', [['1', 1]]]]],
      ['strong:H1254B', [['Gen.4', [['8', 0]]]]],
      ['strong:H1254v', [['Gen.4', [['8', 1]]]]],
    ],
  );
  assert.equal(body.missing, undefined);
  const mark = await ask('translation', 'meaning', {
    refs: ['John.1.1'],
    words: ['strong:G9999', 'strong:G0746'],
    books: ['Mark'],
  });
  assert.deepEqual(mark.missing, [
    ['strong:G9999', 'no article'],
    ['strong:G9999', 'no use found'],
    ['strong:G0746', 'no use in these books'],
  ]);
  // The Greek of an Old Testament book is searched in the Septuagint.
  for (const refs of [['Gen.1.1'], ['lxx:Sir.1.1-2']]) {
    const old = await ask('translation', 'meaning', {
      refs,
      words: ['strong:G0746'],
      books: ['Gen'],
    });
    assert.deepEqual(
      old.uses.map((u: Json) => [u.src, u.p]),
      [['rahlfs', [['Gen.1', [['1', 0]]]]]],
      refs[0],
    );
    assert.equal(old.missing, undefined);
  }
  // An article found under the plain number serves the word with a letter too.
  const both = await ask('word', 'text', {
    words: ['strong:G0746', 'strong:G0746G'],
  });
  assert.equal(both.missing, undefined);
  // A book without a use does not end a survey book by book; a word without any does.
  const survey = await ask('word', 'meaning', {
    words: ['strong:G0746'],
    books: ['Rom'],
  });
  assert.doesNotMatch(survey.then, /Nothing was found/);
  const unknown = await ask('word', 'meaning', {
    words: ['strong:G9999'],
    books: ['Rom'],
  });
  assert.match(unknown.then, /Nothing was found/);
});

test('of a very common word the verses nearest the passage come in wording, and the rest is named', async () => {
  const args = {refs: ['lxx:Sir.1.3'], words: ['strong:G3056']};
  const bounds = {MAX_WORD_VERSES: 1};
  const body = await ask('translation', 'meaning', args, bounds);
  assert.equal(records(body.wording, 'rahlfs').length, 1);
  assert.equal(body.uses.at(-1).p[0][1].length, 2, 'every use is listed');
  assert.deepEqual(reasons(body, body.missing.at(-1)[1]), ['strong:G3056']);
  assert.match(body.missing.at(-1)[1], /^1 of its 2 verses in rahlfs Sir /);
  // A reference without a verse still names its book.
  const none = await ask('translation', 'meaning', {
    ...args,
    refs: ['lxx:Sir.1.99'],
  });
  assert.deepEqual(records(none.wording, 'rahlfs'), ['Sir.1.2', 'Sir.1.3']);
  // A word study leaves nothing out.
  const word = {words: args.words, books: ['Sir']};
  const whole = await ask('word', 'meaning', word, bounds);
  assert.deepEqual(records(whole.wording, 'rahlfs'), ['Sir.1.2', 'Sir.1.3']);
  assert.equal(whole.missing, undefined);
  // Nearest the passage in its book, from the start in another.
  const pick = (uses: Record<string, number[]>, near: string[], most: number) =>
    wordingOf(
      [
        {
          use: {words: ['w'], key: 'w', src: 'tagnt', search: []},
          source: {id: 'tagnt', scheme: 's'},
          chapters: Object.entries(uses).map(([chapter, verses]) => [
            chapter,
            verses.map(v => [String(v), 0]),
          ]),
        } as unknown as Hit,
      ],
      {words: ['w'], books: ['Rom', 'Gal'], near, most},
    );
  const upTo = (n: number) => Array.from({length: n}, (_, i) => i + 1);
  // Inside a long chapter, on both sides.
  assert.deepEqual(
    pick({'Rom.1': upTo(31)}, ['Rom.1.26', 'Rom.1.27'], 4).refs,
    ['s:Rom.1.25', 's:Rom.1.26', 's:Rom.1.27', 's:Rom.1.28'],
  );
  // A passage across a chapter border keeps both sides of it.
  assert.deepEqual(
    pick(
      {'Rom.7': upTo(25), 'Rom.8': upTo(39), 'Rom.9': upTo(33)},
      ['Rom.8.38', 'Rom.8.39', 'Rom.9.1', 'Rom.9.2'],
      6,
    ).refs,
    ['8.37', '8.38', '8.39', '9.1', '9.2', '9.3'].map(v => `s:Rom.${v}`),
  );
  const other = pick(
    {'Rom.8': [1, 2], 'Gal.1': [4, 6], 'Gal.5': [1]},
    ['Rom.8.1'],
    2,
  );
  assert.deepEqual(other.refs, [
    's:Rom.8.1',
    's:Rom.8.2',
    's:Gal.1.4',
    's:Gal.1.6',
  ]);
  assert.equal(other.cut.length, 1);
});

test('many uses of a word stay cheap: a scheme map is prepared once', async () => {
  const {t} = c;
  const reads: string[] = [];
  const objects = t.evidence.objects;
  const get = objects.get.bind(objects);
  objects.get = key => {
    reads.push(key);
    return get(key);
  };
  await ask('word', 'meaning', {
    words: ['strong:G3056', 'strong:G4678', 'strong:G2936'],
    books: ['Sir'],
  });
  objects.get = get;
  assert.equal(reads.filter(key => key === 'schemes/lxx/Sir.ndjson').length, 1);
});

test('the step reading gives parallels as references and echoes by chapter; conclude brings no evidence', async () => {
  const body = await ask('explanation', 'reading', {refs: ['Gen.1.1']});
  assert.deepEqual(body.parallels, [
    {src: ['step-ot-parallels'], by: ['STEP'], p: [['Gen.1.1', ['Gen.4.8']]]},
  ]);
  assert.deepEqual(body.echoes, [
    {to: 'Gen.31', at: [['Gen.1.1', 'Gen.31.55', 'אֶ֫רֶץ בָּרָא']]},
    {to: 'Gen.4', at: [['Gen.1.1', 'Gen.4.8', 'שָׂדֶה בָּרָא']]},
    {to: 'Gen.32', at: [['Gen.1.1', 'Gen.32.1', 'אֱלֹהִים הָלַךְ']]},
  ]);
  assert.ok(body.src.echoes.credit);
  const both = await ask('explanation', 'reading', {
    refs: ['Gen.1.1', 'Gen.4.8'],
  });
  assert.deepEqual(
    both.echoes.map(({to}: {to: string}) => to),
    ['Gen.31', 'Gen.32'],
    'an echo within the passage is no other place',
  );
  const across = await ask('explanation', 'reading', {
    refs: ['Gen.3.24', 'Gen.4.8'],
  });
  assert.deepEqual(across.echoes, [
    {to: 'Gen.31', at: [['Gen.4.8', 'Gen.31.55', 'שָׂדֶה קוּם']]},
  ]);
  const {quotes, allusions} = await ask('translation', 'text', {
    refs: ['John.1.1'],
  });
  const later = await ask('explanation', 'reading', {refs: ['John.1.1']});
  assert.deepEqual(later.echoes, [
    {to: 'Mark.12', at: [['John.1.1', 'Mark.12.14', 'λόγος θεός']]},
  ]);
  assert.ok(later.src['echoes-nt'].credit);
  assert.equal(later.parallels, undefined);
  assert.deepEqual(later.contents, [
    'text',
    'quotes',
    'allusions',
    'echoes',
    'crossrefs',
  ]);
  assert.deepEqual(
    [later.quotes, later.allusions],
    [quotes, allusions],
    'the leads the translation gave',
  );
  assert.deepEqual(
    Object.keys(await ask('guided', 'conclude', {refs: ['John.1.1']})),
    ['then'],
  );
  const before = c.logs.length;
  const last = await ask('explanation', 'conclude', {refs: ['John.1.1']});
  assert.deepEqual(Object.keys(last), ['then']);
  assert.equal(c.logs.at(before)!.d1, 0);
});

test('the step reading gives the chapters to which several cross references from the passage lead', async () => {
  const crossrefs = async (...refs: string[]) =>
    (await ask('explanation', 'reading', {refs})).crossrefs;
  assert.deepEqual(await crossrefs('John.1.1', 'John.1.34'), [
    {
      to: 'John.10',
      at: [
        ['John.1.1', 'John.10.30-10.33'],
        ['John.1.34', 'John.10.30'],
        ['John.1.34', 'John.10.36'],
      ],
    },
  ]);
  assert.deepEqual(
    await crossrefs('John.5.23', 'John.14.26'),
    [
      {
        to: '2Cor.13',
        at: [
          ['John.5.23', '2Cor.13.13'],
          ['John.14.26', '2Cor.13.13'],
        ],
      },
    ],
    'in reader numbering',
  );
  assert.deepEqual(await crossrefs('John.1.1'), [], 'one link is not enough');
  assert.deepEqual(
    await crossrefs('John.10.30-36'),
    [],
    'links that only lead to the passage are left to `links`',
  );
  const pairs = (to: string, count: number) =>
    Array.from({length: count}, (_, i): [string, string] => [
      'Gen.1.1',
      `${to}.${i + 1}`,
    ]);
  const ranked = crossChapters(
    [
      ...pairs('Gen.1', 9),
      ...pairs('Ps.33', 2),
      ...pairs('Ps.104', 3),
      ...pairs('Ps.104', 3),
      ...Array.from({length: 12}, (_, i) => pairs(`Job.${i + 1}`, 2)).flat(),
    ],
    new Set(['Gen.1']),
  );
  assert.equal(ranked.length, 10);
  assert.deepEqual(
    ranked.slice(0, 3).map(({to, at}) => [to, at.length]),
    [
      ['Ps.104', 3],
      ['Ps.33', 2],
      ['Job.1', 2],
    ],
    'the most links first, each once, without the own chapter',
  );
});

test('the relations that start from a chapter are found by their place in the file of its book', () => {
  const entry = (
    low: string,
    part: string,
    offset: number,
  ): [string, string, string, number, number] => [low, low, part, offset, 10];
  const entries = [
    entry('1', 'John', 500),
    entry('1', 'John', 20),
    entry('1', 'Gen', 530),
    entry('2', 'John', 510),
    // It leads to a verse of its own chapter: one entry for each side.
    entry('2', 'John', 520),
    entry('9', 'John', 520),
    entry('3', 'John', 530),
    entry('3', 'John', 900),
    entry('3', 'John', 910),
  ];
  assert.deepEqual([...longestRun(entries, 'John')], [0, 3, 4, 5, 6]);
  assert.deepEqual([...longestRun(entries, 'Gen')], [2]);
  assert.deepEqual([...longestRun(entries, 'Mark')], []);
});

test('in a guided study scripture brings the units of the strongest echoes, each once', async () => {
  const guided = await ask('guided', 'scripture', {refs: ['John.1.1']});
  assert.deepEqual(guided.contents, [
    'quotes',
    'allusions',
    'echoes',
    'beside',
  ]);
  // The strongest passages come in wording, a literary unit once whatever number of its verses are echoes.
  assert.deepEqual(records(guided.beside, 'tagnt'), ['Mark.12.14']);
  const beside = async (refs: string[]) => {
    const input = {kind: 'guided', refs} as const;
    const before = await beforeFor(input, 'scripture');
    const parts = await c.follow('study', {
      ...input,
      step: 'scripture',
      ...before,
    });
    return parts.flatMap(part =>
      part.beside ? records(part.beside, 'tahot') : [],
    );
  };
  assert.deepEqual(await beside(['Gen.1.1']), [
    'Gen.32.1',
    'Gen.32.2',
    'Gen.4.8',
  ]);
  assert.deepEqual(await beside(['Gen.4.8']), ['Gen.32.1', 'Gen.32.2']);
  assert.deepEqual(
    await beside(['Gen.32.1']),
    ['Gen.4.8'],
    'a parallel comes in addition to the first four',
  );
  assert.deepEqual(
    await beside(['Gen.1.1', 'Gen.31.55']),
    ['Gen.4.8'],
    'the units of the passage itself came before',
  );
});

test('a passage that tells the same is named and takes no place from the others', () => {
  type Echo = Parameters<typeof echoesOf>[0][number]['to'][number];
  const echo = (parts: number[], to: string, parallel?: 'parallel'): Echo => [
    `${to}.1`,
    parts.reduce((x, y) => x + y),
    [
      ...parts.map((part, i): Echo[2][number] => [
        'Mark.1.1',
        `${to}.${i + 1}`,
        'λόγος',
        part,
        ...((parallel ? [parallel] : []) as [parallel?: 'parallel']),
      ]),
      // What stands outside the passage does not mark it.
      ['Mark.1.2', `${to}.20`, 'λόγος', 900, 'parallel'],
    ],
  ];
  const echoes = echoesOf(
    [
      {
        to: [
          echo([500], 'Matt.5', 'parallel'),
          echo([400], 'Matt.6', 'parallel'),
          echo([90], 'John.1', 'parallel'),
          echo([80], 'Luke.1', 'parallel'),
          // One strong pair comes before two of half its strength.
          echo([55, 55], 'Acts.2'),
          echo([100], 'Acts.1'),
          ...[3, 4, 5, 6, 7, 8, 9, 10].map(chapter =>
            echo([60 - chapter], `Acts.${chapter}`),
          ),
        ],
      },
    ],
    ['Mark.1.1'],
  );
  const names = (all: typeof echoes) => all.map(({to}) => to);
  assert.deepEqual(names(echoes.filter(({parallel}) => parallel)), [
    'Matt.5',
    'Matt.6',
    'John.1',
    'Luke.1',
  ]);
  assert.deepEqual(
    names(echoes.filter(({parallel}) => !parallel)),
    [1, 2, 3, 4, 5, 6, 7, 8].map(chapter => `Acts.${chapter}`),
  );
  assert.deepEqual(names(inWording(echoes)), [
    'Matt.5',
    'Acts.1',
    'John.1',
    'Acts.2',
    'Acts.3',
    'Acts.4',
  ]);
});

test('an explanation has its own steps; each gives its lesson and opens the next', async () => {
  const refs = ['John.1.1'];
  for (const step of ['whole', 'scripture'] as const)
    assert.match(
      await refused({kind: 'explanation', step, refs}),
      /^step: explanation has the steps world, reading, conclude/,
    );
  const reading = {kind: 'explanation', step: 'reading', refs} as const;
  const before = await beforeFor(reading, 'reading');
  assert.match(
    await refused({...reading, answers: before.answers}),
    /^mark: the step reading needs the mark .* of the step world for the same refs/,
  );
  assert.match(
    await refused({...reading, mark: before.mark, answers: ['one']}),
    /^answers: the step reading needs one answer for each of the 5 questions of the step world/,
  );
  const {body, error} = await c.call('study', {...reading, ...before});
  assert.ok(!error, JSON.stringify(body));
  assert.equal(body.beside, undefined, 'only leads: it opens what helps');
});

test('a written translation is checked against the wording of each base text and the words that return', async () => {
  const refs = ['John.1.1', 'Gen.1.1'];
  const body = await ask('translation', 'conclude', {refs});
  assert.deepEqual(body.contents, ['text', 'repeated']);
  assert.equal(body.text.view, 'all');
  assert.deepEqual(records(body.text, 'tagnt'), ['John.1.1']);
  assert.deepEqual(records(body.text, 'tahot'), ['Gen.1.1']);
  assert.deepEqual(
    body.repeated,
    (await ask('translation', 'text', {refs})).repeated,
  );
  const asked = questions(GUIDANCE, 'translation', 'meaning');
  assert.match(asked.at(-1)!, /translation of all the verses/);
  const message = await refused({
    kind: 'translation',
    step: 'conclude',
    refs,
    mark: await markOf({kind: 'translation', refs}, 'meaning'),
    answers: asked.map((_, i) => (i === asked.length - 1 ? '' : 'found')),
  });
  assert.ok(message.includes(asked.at(-1)!), 'not without the translation');
  // Sixty long verses in a script of three bytes a letter still fit.
  const whole = await c.call('study', {
    kind: 'translation',
    step: 'conclude',
    refs,
    mark: await markOf({kind: 'translation', refs}, 'meaning'),
    answers: asked.map((_, i) =>
      i === asked.length - 1 ? 'अ'.repeat(13_000) : 'found',
    ),
  });
  assert.ok(!whole.error, whole.text);
});

test('a word that returns is one word in every sense letter, and in its written variants only once', () => {
  const word = (l: string[], m: string) => ({t: 'x', lem: 'שׁוּב', l, m});
  const verses = [
    {
      src: 'tahot',
      record: {
        r: 'Ps.23.3',
        w: [
          {
            ...word(['strong:H7725H'], 'morph-heb:HVpi3ms'),
            v: [word(['strong:H7725G'], 'morph-heb:HVqi3ms')],
          },
          word(['strong:H9003', 'strong:H3068G'], 'morph-heb:HR/Npt'),
        ],
      },
    },
    {
      src: 'tahot',
      record: {
        r: 'Ps.23.6',
        w: [word(['strong:H9001', 'strong:H7725G'], 'morph-heb:Hc/Vqq1cs')],
      },
    },
  ];
  assert.deepEqual(repeated(verses), [
    {
      src: 'tahot',
      k: 'strong:H7725',
      lem: 'שׁוּב',
      at: ['Ps.23.3', 'Ps.23.6'],
    },
  ]);
  assert.deepEqual(repeated(verses.slice(0, 1)), []);
});

test('a quotation says where kyrios stands for the divine name', async () => {
  const other = await collection();
  const {objects} = other.t.evidence;
  // Words of the same length in the stored records, so that their addresses hold.
  const change = (key: string, from: string, to: string) => {
    const text = new TextDecoder().decode(objects.get(key));
    assert.ok(text.includes(from), from);
    assert.equal(Buffer.byteLength(from), Buffer.byteLength(to));
    objects.set(key, new TextEncoder().encode(text.replaceAll(from, to)));
  };
  const args = {kind: 'translation', step: 'text', refs: ['John.1.1']};
  const quote = async () => (await other.call('study', args)).body.quotes[0];
  assert.ok(!('yhwh' in (await quote())), 'neither side has the name');
  change('text/tagnt/John.1.ndjson', 'strong:G3056', 'strong:G2962');
  assert.ok(!('yhwh' in (await quote())), 'the Hebrew has another word');
  const stored = new TextDecoder().decode(
    objects.get('text/tahot/Gen.1.ndjson'),
  );
  const [, [, word]] = [...stored.matchAll(/"t":"([^"]*)"/g)];
  const points = (Buffer.byteLength(word) - 8) / 2;
  change('text/tahot/Gen.1.ndjson', word, `יהוה${'\u05b0'.repeat(points)}`);
  const {kyrios, yhwh} = await quote();
  assert.deepEqual([kyrios, yhwh], [['John.1.1'], ['heb-mt:Gen.1.1']]);
});

test('nothing found is said, and the study does not go on', async () => {
  const body = await ask('translation', 'text', {refs: ['John.3.16']});
  assert.match(body.then, /Nothing was found/);
  assert.deepEqual(body.text.missing, [['John.3.16', 'none']]);
  const word = await ask('word', 'text', {words: ['strong:G9999']});
  assert.match(word.then, /Nothing was found/);
  assert.deepEqual(word.missing, [['strong:G9999', 'no article']]);
});

test('arguments a kind or step does not take are refused with what to do', async () => {
  const refs = ['John.1.1'];
  const cases: [object, RegExp][] = [
    [{kind: 'word', step: 'whole', words: ['strong:G0746']}, /has the steps/],
    [{kind: 'translation', step: 'text'}, /refs: name the passage/],
    [{kind: 'word', step: 'text'}, /words: name the word/],
    [
      {kind: 'explanation', step: 'text', refs},
      /has the steps world.*after every step of kind translation/,
    ],
    [
      {kind: 'translation', step: 'text', refs, words: ['strong:G0746']},
      /only in the step meaning/,
    ],
    [{kind: 'translation', step: 'text', refs, books: ['John']}, /books: only/],
    [{kind: 'word', step: 'text', words: ['theos']}, /a word is/],
    [{kind: 'translation', step: 'text', refs: ['Ps.119']}, /literary units/],
    [{kind: 'translation', step: 'text', refs: ['Jn 1:1']}, /a reference is/],
    [{kind: 'sermon', step: 'text', refs}, /kind/],
    [
      {
        kind: 'word',
        step: 'meaning',
        words: ['strong:G0746'],
        books: ['Marcus'],
        ...(await beforeFor(
          {kind: 'word', words: ['strong:G0746']},
          'meaning',
        )),
      },
      /unknown book/,
    ],
  ];
  for (const [args, message] of cases)
    assert.match(await refused(args), message, JSON.stringify(args));
});

test('each step needs an answer to every question of the step before; answers go nowhere', async () => {
  const refs = ['Gen.4.8'];
  const asked = questions(GUIDANCE, 'translation', 'text');
  const secret = 'a finding of the reader';
  const step = {kind: 'translation', step: 'setting', refs};
  for (const answers of [
    undefined,
    [],
    asked.slice(1).map(() => secret),
    asked.map((_, i) => (i ? secret : ' ')),
  ]) {
    const message = await refused({...step, ...(answers && {answers})});
    assert.ok(message.includes(asked.at(-1)!), 'the questions to answer');
    assert.ok(!message.includes(secret));
  }
  assert.match(
    await refused({...step, step: 'text', answers: [secret]}),
    /first step/,
  );
  assert.match(
    await refused({...step, answers: asked.map(() => 'x'.repeat(9000))}),
    /at most/,
  );
  const before = c.logs.length;
  const {mark} = await beforeFor({kind: 'translation', refs}, 'setting');
  const args = {...step, mark, answers: asked.map(() => secret)};
  const responses = await c.follow('study', args, {
    MAX_RESULT_BYTES: 5000,
    MIN_SLICE_BYTES: 400,
  });
  assert.ok(responses.length > 1);
  for (const {next} of responses)
    if (next)
      assert.ok(!Buffer.from(next, 'base64url').toString().includes(secret));
  const logged = c.logs.slice(before);
  assert.ok(!JSON.stringify(logged).includes(secret));
  for (const line of logged)
    assert.deepEqual([line.kind, line.step], ['translation', 'setting']);
  await refused({...step, mark, answers: [secret]});
  const failed = c.logs.at(-1)!;
  assert.deepEqual(
    [failed.outcome, failed.kind, failed.step],
    ['error', 'translation', 'setting'],
  );
  await refused({kind: secret, step: secret});
  assert.ok(!JSON.stringify(c.logs.at(-1)).includes(secret));
  assert.ok(!JSON.stringify(logged).includes('Gen.4.8'), 'no reference');
});

test('a step gives its mark with its last response only, and the next step needs it for the same passage', async () => {
  const refs = ['John.1.1', 'Gen.1.1'];
  const small = {MAX_RESULT_BYTES: 7300, MIN_SLICE_BYTES: 400};
  const responses = await c.follow(
    'study',
    {kind: 'translation', step: 'text', refs},
    small,
  );
  const mark = await markOf({kind: 'translation', refs}, 'text');
  assert.ok(responses.length > 1);
  assert.deepEqual(
    responses.map(({then}) => then.includes(mark)),
    responses.map((_, i) => i === responses.length - 1),
  );
  const {answers} = await beforeFor({kind: 'translation', refs}, 'setting');
  const setting = {kind: 'translation', step: 'setting', refs, answers};
  const wrong = [
    undefined,
    'x',
    await markOf({kind: 'translation', refs}, 'setting'),
    await markOf({kind: 'guided', refs}, 'text'),
    await markOf({kind: 'translation', refs: ['John.1.1']}, 'text'),
  ];
  for (const other of wrong) {
    const message = await refused({...setting, ...(other && {mark: other})});
    assert.match(message, /^mark: .*step text/);
    assert.ok(!message.includes(mark), 'the refusal gives no mark');
  }
  const {error, body} = await c.call('study', {
    ...setting,
    refs: [...refs].reverse(),
    mark,
  });
  assert.ok(!error, JSON.stringify(body));
  assert.doesNotMatch(JSON.stringify(c.logs), new RegExp(mark));
  const nothing = await ask('translation', 'text', {refs: ['3John.1.1']});
  assert.doesNotMatch(nothing.then, /mark/, 'nothing found, no way on');
});

test('an explanation goes on from the finished translation of the same passage', async () => {
  const refs = ['John.1.1'];
  const step = {kind: 'explanation', step: 'world', refs} as const;
  const translation = 'In the beginning was the Word';
  const mark = await markOf({kind: 'translation', refs}, 'conclude');
  for (const answers of [undefined, [], [' ']]) {
    const message = await refused({...step, mark, ...(answers && {answers})});
    assert.match(message, /study it first with `kind` "translation"/);
    assert.match(message, /The translation you gave the reader/);
  }
  for (const other of [
    undefined,
    await markOf({kind: 'translation', refs}, 'meaning'),
    await markOf({kind: 'translation', refs: ['Gen.1.1']}, 'conclude'),
  ]) {
    const message = await refused({
      ...step,
      answers: [translation],
      ...(other && {mark: other}),
    });
    assert.match(message, /^mark: .*finished translation/);
    assert.ok(!message.includes(mark), 'the refusal gives no mark');
  }
  // The last step of the translation gives what the first of the explanation takes.
  const last = await ask('translation', 'conclude', {refs});
  assert.match(
    last.then,
    /If only a translation was asked, the study ends here/,
  );
  assert.ok(last.then.includes(mark));
  const {body, error} = await c.call('study', {
    ...step,
    mark,
    answers: [translation],
  });
  assert.ok(!error, JSON.stringify(body));
  assert.deepEqual(body.contents, ['text', 'sections']);
  assert.deepEqual(records(body.text, 'tagnt'), refs);
  assert.doesNotMatch(JSON.stringify(c.logs), new RegExp(translation));
});

test('a passage of a guided study begins with its translation and the questions of the plan', async () => {
  const refs = ['John.1.1'];
  const study = {kind: 'guided', step: 'whole', refs} as const;
  const asked = questionsIn(GUIDANCE.plan);
  assert.ok(asked.length);
  const {answers: given, mark} = await beforeFor(
    {kind: 'guided', refs},
    'whole',
  );
  assert.equal(given!.length, asked.length + 1);
  for (const answers of [undefined, ['only one'], given!.map(() => ' ')]) {
    const message = await refused({...study, mark, ...(answers && {answers})});
    assert.match(message, /`guide_plan`/);
    assert.ok(message.includes(asked.at(-1)!.replace(/^\d+/, '')));
  }
  assert.ok((await ask('guided', 'whole', {refs})).text);
  const many = ['Mark.12.14-15', 'John.1.1', 'Gen.1.1'];
  assert.match(
    await refused(
      {
        ...study,
        refs: many,
        ...(await beforeFor({kind: 'guided', refs: many}, 'whole')),
      },
      {MAX_GUIDED_VERSES: 3},
    ),
    /4 verses, at most 3 .* guided/,
  );
});

const inText = (group: string) => (body: Json) =>
  (body[group]?.passages ?? []).flatMap((p: Json) =>
    (p.texts ?? []).flatMap((t: Json) =>
      (t.records ?? []).map((r: Json) => [`${group} ${t.src}`, r]),
    ),
  );
const inLinks = (group: string) => (body: Json) =>
  (body[group]?.links ?? []).map((l: Json) => [group, l.rec]);
const inList = (group: string) => (body: Json) =>
  (body[group] ?? []).map((v: Json) => [group, v]);
/** Where each group of a step holds its evidence. */
const HOLDERS: ((body: Json) => [string, Json][])[] = [
  ...['text', 'quoted', 'sections', 'beside', 'wording'].map(inText),
  ...['clauses', 'aligned', 'things'].map(inLinks),
  ...['quotes', 'allusions', 'words', 'names'].map(inList),
  ...['entries', 'family', 'parallels', 'echoes', 'crossrefs'].map(inList),
  body => Object.entries(body.forms ?? {}),
  body =>
    (body.uses ?? []).flatMap((use: Json) =>
      use.p.map((chapter: Json) => [`uses ${use.key} ${use.src}`, chapter]),
    ),
];

/** Every evidence value of a sequence, by the group that holds it; slices joined. */
function evidenceOf(responses: Json[]) {
  const out: string[] = [];
  let part = '';
  for (const [place, value] of responses.flatMap(body =>
    HOLDERS.flatMap(values => values(body)),
  )) {
    if (!Array.isArray(value?.slice)) {
      out.push(`${place} ${JSON.stringify(value)}`);
      continue;
    }
    part += value.t;
    if (value.slice[0] < value.slice[1]) continue;
    out.push(`${place} ${part}`);
    part = '';
  }
  return out.sort();
}

test('small responses and reads give the same evidence once, in every step', async () => {
  const refs = ['John.1.1', 'Mark.12.14-15', 'Gen.1.1', 'Gen.4.8'];
  const words = ['strong:G0746', 'strong:H1254A'];
  const cases: [Kind, Step, object][] = [
    ['translation', 'text', {refs}],
    ['translation', 'setting', {refs}],
    ['translation', 'meaning', {refs, words}],
    ['explanation', 'world', {refs}],
    ['explanation', 'reading', {refs}],
    ['word', 'text', {words, refs}],
    ['word', 'meaning', {words, books: ['John', 'Gen']}],
  ];
  for (const [kind, step, own] of cases) {
    const args = {
      kind,
      step,
      ...own,
      ...(await beforeFor({kind, ...own}, step)),
    };
    const whole = evidenceOf(await c.follow('study', args));
    assert.ok(whole.length, `${kind} ${step}`);
    for (const bounds of [
      {MAX_RESULT_BYTES: 7300, MIN_SLICE_BYTES: 400},
      {MAX_STEP_READ_BYTES: 3000, RANGE_GAP: 100},
      {MAX_STEP_READS: 2},
      {MAX_STEP_LOOKUPS: 2},
      {MAX_REFS: 20, MAX_CHAPTERS: 2, MAX_VERSES: 2},
    ]) {
      const responses = await c.follow('study', args, bounds);
      assert.deepEqual(
        evidenceOf(responses),
        whole,
        `${kind} ${step} ${JSON.stringify(bounds)}`,
      );
      const last = responses.at(-1)!.then;
      for (const {then} of responses.slice(0, -1))
        assert.match(then, /More evidence/);
      assert.doesNotMatch(last, /More evidence|Nothing was found/);
    }
  }
});

test('a cursor outside the step, or of another tool, is refused', async () => {
  const {next} = await ask(
    'translation',
    'text',
    {refs: ['John.1.1', 'Gen.1.1']},
    {MAX_RESULT_BYTES: 7300, MIN_SLICE_BYTES: 400},
  );
  const cursor = JSON.parse(Buffer.from(next, 'base64url').toString());
  assert.equal(cursor.a.answers, undefined);
  for (const k of [
    [99, 'null'],
    [0, '{'],
    [0],
    ['0', 'null'],
    [0, 'null', 'x'],
  ]) {
    const forged = Buffer.from(JSON.stringify({...cursor, k})).toString(
      'base64url',
    );
    await refused({cursor: forged});
  }
  const other = await c.call('passage', {cursor: next});
  assert.equal(other.body.error.code, 'invalid_input');
});

test('content words, reading text and the outline of a brief lexicon', () => {
  for (const [src, code, content] of [
    ['tahot', 'morph-heb:HR/Ncfsa', true],
    ['tahot', 'morph-heb:HNpm', false],
    ['tahot', 'morph-heb:HC/To', false],
    ['tahot', 'morph-heb:AVqp3ms', true],
    ['tahot', 'morph-heb:HR/Sp2ms', false],
    ['tagnt', 'morph-grk:N-NSM-T', true],
    ['tagnt', 'morph-grk:N-NSM-P', false],
    ['tagnt', 'morph-grk:N-GSF-L', false],
    ['tagnt', 'morph-grk:PREP', true],
    ['tagnt', 'morph-grk:T-NSM', false],
    ['tagnt', 'morph-grk:CONJ', false],
    ['rahlfs', 'morph-grk:V-AAI3S', true],
    ['rahlfs', 'morph-grk:P', true],
    ['rahlfs', 'morph-grk:RA-NSM', false],
    ['rahlfs', 'morph-grk:C', false],
  ] as const)
    assert.equal(isContent(src, code), content, `${src} ${code}`);
  assert.equal(
    readingText(
      '<w>אֵשׁ</w> 377 <def>fire</def> <sense n="1"><def>fire</def>,  of war</sense> <sense><stem>Qal</stem></sense><br />end <a title="x">Refs</a>',
    ),
    'אֵשׁ 377 fire\n1. fire, of war\nQal\nend Refs',
  );
  const body =
    "<b>one</b>: <ref='Mat.6.25'>Mat.6:25</ref>, al.; of <b>angels</b>, <ref='Rev.1.20-2:1'>Rev.1:20-2:1</ref>, <ref='Heb.1.4'>Heb.1:4;</ref> end<BR />two: <ref='Mrk.3.4; 9.42-44, 48'>Mrk.3:4</ref>, end<BR />three <ref='Jude.6'>Ju 6</ref>, <ref='3Jn.11'>3Jn.11</ref><BR />four <ref='Psa.2.7'>Psa.2:7</ref>, <ref='1Ki.8.3'>1Ki.8:3</ref>, <ref='Est.1.2'>Est.1:2</ref>";
  const cited = (verse: string) =>
    readingText(outline(body, new Set([verse]))).split('\n');
  const short = [
    'one: … al.; of angels, … end',
    'two: … end',
    'three …',
    'four …',
  ];
  assert.deepEqual(cited('Mark.4.8'), short, 'every sense, no references');
  const whole = [
    'one: Mat.6:25, al.; of angels, Rev.1:20-2:1, Heb.1:4; end',
    'two: Mrk.3:4, end',
    'three Ju 6, 3Jn.11',
    'four Psa.2:7, 1Ki.8:3, Est.1:2',
  ];
  for (const [verse, line] of [
    ['Matt.6.25', 0],
    ['Rev.2.1', 0],
    ['Mark.9.43', 1],
    ['Mark.9.48', 1],
    ['Jude.1.6', 2],
    ['3John.1.11', 2],
    ['Ps.2.7', 3],
    ['1Kgs.8.3', 3],
    ['EsthGr.1.2', 3],
  ] as const)
    assert.deepEqual(
      cited(verse),
      short.map((sense, i) => (i === line ? whole[i] : sense)),
      verse,
    );
});

test('every kind begins with text, or with the whole after a translation, and ends with its conclusion', () => {
  for (const [kind, steps] of Object.entries(STEPS)) {
    assert.equal(
      steps[0],
      kind === 'explanation' ? 'world' : kind === 'guided' ? 'whole' : 'text',
    );
    assert.equal(steps.at(-1), 'conclude');
  }
});

test('articles with the same body are given once, with their headwords where these differ', () => {
  const am = {id: 'strong:G1510', h: 'εἰμί', gloss: 'to be', b: 'body'};
  const was = {id: 'strong:G2258', h: 'ἦν', gloss: 'was', b: 'body'};
  const other = {id: 'strong:G2277', h: 'ἤτω', gloss: 'let be', b: 'other'};
  assert.deepEqual(merged([am, other, was]), [
    {
      id: [am.id, was.id],
      h: ['εἰμί', 'ἦν'],
      gloss: ['to be', 'was'],
      b: 'body',
    },
    other,
  ]);
  const throwing = {id: 'strong:G0906G', h: 'βάλλω', gloss: 'throw', b: 'body'};
  const putting = {...throwing, id: 'strong:G0906H', gloss: 'put'};
  assert.equal(merged([throwing, putting])[0].h, 'βάλλω');
  const bare = [{id: 'strong:G0001'}, {id: 'strong:G0002'}];
  assert.deepEqual(merged(bare), bare);
});

test('known leaves out what the host has: the credit and citation of its sources, and all of a step but its questions', async () => {
  const refs = ['John.1.1', 'Gen.1.1'];
  const args = {kind: 'translation', step: 'text', refs} as const;
  const small = {MAX_RESULT_BYTES: 9000, MIN_SLICE_BYTES: 400};
  const known = ['step', 'tagnt'];
  const whole = await c.follow('study', args, small);
  const less = await c.follow('study', {...args, known}, small);
  assert.deepEqual(evidenceOf(less), evidenceOf(whole), 'no evidence is lost');
  const given = (responses: Json[]) =>
    responses.flatMap(({src = {}}) => Object.entries<Json>(src));
  for (const [id, entry] of given(less)) {
    assert.ok(entry.kind && entry.scheme, id);
    assert.equal('cite' in entry, id !== 'tagnt', id);
    assert.equal('credit' in entry, id !== 'tagnt', id);
  }
  assert.ok(given(less).some(([id]) => id === 'tagnt'));
  assert.ok(given(less).some(([id]) => id === 'tahot'));
  const {preface} = await c.call('study', {...args, known});
  const {steps} = GUIDANCE;
  for (const question of questions(GUIDANCE, 'translation', 'text'))
    assert.ok(preface!.includes(question));
  assert.ok(preface!.length < steps.text.length / 3);
  const every = ['step', ...Object.keys(SOURCE_USES)];
  assert.ok(!(await c.call('study', {...args, known: every})).error);
  const other = await c.call('study', {...args, known: ['tagnt']});
  assert.equal(other.preface, `${steps.text.trimEnd()}\n`);
  for (const [name, call] of [
    ['passage', {refs: ['John.1.1']}],
    ['occurrences', {key: 'lemma:λόγος'}],
    ['links', {ref: 'John.1.1'}],
    ['entries', {keys: ['strong:G0746']}],
  ] as const) {
    const before = (await c.call(name, call)).body;
    const ids = Object.keys(before.src);
    const {body} = await c.call(name, {...call, known: ids});
    for (const id of ids)
      assert.deepEqual(Object.keys(body.src[id]), ['kind', 'scheme'], name);
    // A cursor carries the arguments, `known` among them.
    const rest = (result: Json) => ({...result, src: 0, next: 0});
    assert.deepEqual(rest(body), rest(before), name);
  }
});
