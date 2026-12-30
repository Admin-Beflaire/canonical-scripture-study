/** The MACULA modules on excerpts of the source (see fixtures/NOTICE.md) and on invented trees. */
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MODULES} from '../src/modules.ts';
import {syntaxAdapter} from '../src/common/syntax.ts';
import {loadLicences} from '../src/common/licences.ts';
import type {Rec} from '../src/context.ts';
import {ADMISSION, instance} from './harness.ts';

const encode = (text: string) => new TextEncoder().encode(text);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));

const FILES: Record<string, ReadonlyMap<string, Uint8Array>> = {
  'macula-greek': new Map([
    ['04-john.xml', fixture('macula-john-excerpt.xml')],
  ]),
  'macula-hebrew': new Map([
    ['macula-hebrew.zip', fixture('macula-hebrew-excerpt.zip')],
  ]),
};

function articles(id: string, inputs = FILES[id]): Rec[] {
  const {adapter} = MODULES.get(id)!;
  return adapter
    .map(adapter.read(inputs))
    .flatMap(({records}) => records)
    .map(({record}) => record);
}

const word = (no: number, t: string, attributes = '') =>
  `<w ref="JHN 1:2!${no}" xml:id="n4300100200${no}" ${attributes}>${t}</w>`;
const sentence = (content: string) =>
  `<book><sentence><p>text</p>${content}</sentence></book>`;
const outlineOf = (content: string) =>
  articles('macula-greek', new Map([['x.xml', encode(sentence(content))]]))[0];

test('a Greek sentence becomes an outline with referents and participants', () => {
  const record = articles('macula-greek')[1];
  assert.deepEqual(record, {
    id: 'note:syntax.John.1.3',
    p: [{s: 'John.1.3', n: 'John.1.3'}],
    b: `clause:
  s: πάντα
  adv: δι αὐτοῦ
  v: ἐγένετο
group:
  καὶ
  clause:
    adv: χωρὶς αὐτοῦ
    v: ἐγένετο
    adv: οὐδὲ
    s:
      ἕν
      clause apposition nominalized:
        s: ὃ
        v: γέγονεν`,
    by: 'MACULA',
    ref: [
      ['αὐτοῦ 1:3!3', 'λόγος 1:1!17'],
      ['αὐτοῦ 1:3!7', 'λόγος 1:1!17'],
      ['ὃ 1:3!11', 'ἕν 1:3!10'],
    ],
    frame: [
      ['ἐγένετο 1:3!4', {A0: ['πάντα 1:3!1']}],
      ['ἐγένετο 1:3!8', {A0: ['ἕν 1:3!10']}],
      ['γέγονεν 1:3!12', {A0: ['ὃ 1:3!11']}],
    ],
  });
});

test('Hebrew joins the parts of a word; the article in the vowels counts in identifiers only', () => {
  const [record] = articles('macula-hebrew');
  const plain = (value: unknown) =>
    JSON.stringify(value).replace(/[\u0591-\u05c7]/g, '');
  assert.ok(plain(record.b).includes('  pp: על [ה/אדם]'));
  assert.equal(
    plain((record.frame as unknown[])[0]),
    '["יפל 2:21!1",{"A0":["יהוה 2:21!2"],"A1":["תרדמה 2:21!4"]}]',
  );
});

const hebrewWord = (id: string, t: string, attributes = '') =>
  `<w ref="GEN 1:1!${Number(id.slice(0, 2))}" xml:id="o010010010${id}" ${attributes}>${t}</w>`;
const hebrewArticle = (content: string): Rec => {
  const {read, map} = syntaxAdapter('macula-hebrew', inputs => inputs);
  const inputs = new Map([['x.xml', encode(sentence(content))]]);
  return map(read(inputs))[0].records[0].record;
};

test('Hebrew references count a compound name as one word and an unwritten article as a part', () => {
  const content = (reference: string) =>
    `<wg class="cl" rule="Np-Appos">${hebrewWord('011', 'ל', 'class="prep"')}<c role="adv">${hebrewWord('012', 'בית', 'class="noun"')}${hebrewWord('021', 'אל', 'class="noun"')}</c>${hebrewWord('031', 'ב', 'class="prep"')}${hebrewWord('031ה', '', 'class="art"')}${hebrewWord('032', 'אב', 'class="noun"')}${hebrewWord('041', 'הוא', `class="pron" participantref="${reference}"`)}</wg>`;
  const record = hebrewArticle(content('010010010012 010010010023'));
  assert.equal(record.b, 'ל/\nadv: בית אל\nב/אב = הוא');
  assert.deepEqual(record.ref, [['הוא 1:1!4', 'בית אל 1:1!1', 'אב 1:1!3']]);
  // One reference that cannot be right makes all of its verse unsure, and one mark says so.
  for (const wrong of ['010010010024', '010010010021'])
    assert.deepEqual(hebrewArticle(content(`010010010012 ${wrong}`)).ref, [
      ['הוא 1:1!4', '?'],
    ]);
});

test('phrases, appositions, repeated labels and unnamed participants', () => {
  const record = outlineOf(
    `<wg><wg role="s" class="np">${word(1, 'α')}<wg class="np" junction="apposition">${word(2, 'β')}${word(3, 'γ')}</wg>${word(6, 'ζ', 'junction="apposition"')}</wg>${word(4, 'δ', 'role="v" frame="A0:n43001002001; A0:n00000000000; A1:;"')}<wg role="err_x" class="adv">${word(5, 'ε')}</wg></wg>`,
  );
  assert.equal(record.b, 's: α [= β γ] = ζ\nv: δ\nadverb phrase: ε');
  assert.deepEqual(record.frame, [['δ 1:2!4', {A0: ['α 1:2!1', '?']}]]);
  assert.equal(outlineOf(`<wg role="p">${word(1, 'α')}</wg>`).b, 'p: α');
  assert.equal(
    outlineOf(
      `<wg class="cl" predication="elided">${word(1, 'α', 'role="s"')}</wg>`,
    ).b,
    'clause elided:\n  s: α',
  );
});

/** The words of one verse of a book: `place` as `ROM 5:1`, and the attributes of each word. */
const verse = (place: string, first: number, words: readonly string[]) =>
  `<sentence>${words
    .map(
      (attributes, i) =>
        `<w ref="${place}!${i + 1}" xml:id="n4300100${first}00${i + 1}" ${attributes}>${'αβγδε'[i]}</w>`,
    )
    .join('')}</sentence>`;
const at = (first: number, no: number) => `n4300100${first}00${no}`;

test('letters leave open who "I", "we" and "you" are; elsewhere that is given', () => {
  const read = (book: string) =>
    articles(
      'macula-greek',
      new Map([
        [
          'x.xml',
          encode(
            `<book>${verse(`${book} 1:1`, 1, ['class="noun"', 'class="noun"'])}${verse(
              `${book} 1:2`,
              2,
              [
                // "We", a participle with the same people, "we" with its pronoun, and "he".
                `class="verb" person="first" subjref="${at(1, 1)}" frame="A0:${at(1, 1)}; A1:${at(1, 2)};"`,
                `class="verb" subjref="${at(1, 1)}" frame="A0:${at(1, 1)};"`,
                `class="pron" morph="P-1NP" referent="${at(1, 1)}"`,
                `class="verb" person="first" subjref="${at(2, 3)}" frame="A0:${at(2, 3)};"`,
                `class="pron" morph="P-GSM" referent="${at(1, 2)}"`,
              ],
            )}</book>`,
          ),
        ],
      ]),
    )[1];
  const own = ['δ 1:2!4', {A0: ['γ 1:2!3']}];
  const letter = read('ROM');
  assert.deepEqual(letter.ref, [['ε 1:2!5', 'β 1:1!2']]);
  assert.deepEqual(letter.frame, [['α 1:2!1', {A1: ['β 1:1!2']}], own]);
  assert.equal(letter.subj, undefined);
  const gospel = read('JHN');
  assert.deepEqual(gospel.ref, [
    ['γ 1:2!3', 'α 1:1!1'],
    ['ε 1:2!5', 'β 1:1!2'],
  ]);
  assert.deepEqual(gospel.frame, [
    ['α 1:2!1', {A0: ['α 1:1!1'], A1: ['β 1:1!2']}],
    ['β 1:2!2', {A0: ['α 1:1!1']}],
    own,
  ]);
});

test('in a letter a word without a person is a guess when only a "we" has its people', () => {
  const [, , record] = articles(
    'macula-greek',
    new Map([
      [
        'x.xml',
        encode(
          `<book>${verse('ROM 1:1', 1, ['class="noun"', 'class="noun"'])}${verse(
            'ROM 1:2',
            2,
            [
              `class="verb" person="first" subjref="${at(1, 1)}"`,
              `class="verb" person="second" subjref="${at(1, 2)}"`,
              `class="verb" person="third" subjref="${at(1, 2)}"`,
              `class="verb" person="first" subjref="${at(3, 4)}"`,
            ],
          )}${verse('ROM 1:3', 3, [
            // The people of "we"; those that a "they" has too; those of this sentence.
            `class="pron" lemma="ἀλλήλων" morph="C-APM" referent="${at(1, 1)}"`,
            `class="verb" subjref="${at(1, 2)}" frame="A0:${at(1, 2)};"`,
            `class="verb" subjref="${at(3, 4)}" frame="A0:${at(3, 4)};"`,
            'class="noun"',
            // A subject that is no participant stays.
            `class="verb" person="third" subjref="${at(1, 2)}" frame="A1:${at(3, 4)};"`,
          ])}</book>`,
        ),
      ],
    ]),
  );
  assert.equal(record.ref, undefined);
  assert.deepEqual(record.subj, [['ε 1:3!5', 'β 1:1!2']]);
  assert.deepEqual(record.frame, [
    ['β 1:3!2', {A0: ['β 1:1!2']}],
    ['γ 1:3!3', {A0: ['δ 1:3!4']}],
    ['ε 1:3!5', {A1: ['δ 1:3!4']}],
  ]);
});

test('the check finds a lost referent or verb', () => {
  const {adapter} = MODULES.get('macula-greek')!;
  const elements = adapter.read(FILES['macula-greek']);
  const mapped = adapter.map(elements);
  const check = (change: (record: Rec) => Rec) =>
    adapter.check(
      elements,
      new Map(
        mapped.map(({key, records}) => [
          key,
          records.map(({record}) => change(structuredClone(record))),
        ]),
      ),
    );
  assert.deepEqual(
    check(record => record),
    [],
  );
  for (const field of ['ref', 'frame'] as const) {
    const items = check(record => ({
      ...record,
      [field]: (record[field] as unknown[] | undefined)?.slice(1),
    }));
    assert.ok(items.some(({detail}) => detail?.includes('words are missing')));
  }
});

test('a bracket closes before the stroke that joins the rest of the word', () => {
  const record = hebrewArticle(
    `<wg role="p"><wg class="pp">${hebrewWord('011', 'ל', 'class="prep"')}${hebrewWord('012', 'נגד', 'class="noun"')}</wg>${hebrewWord('013', 'י', 'class="pron"')}</wg>`,
  );
  assert.equal(record.b, 'p: [ל/נגד]/י');
});

test('trees outside the declared layout are refused', () => {
  for (const content of [
    word(1, 'α', 'role="x"'),
    word(1, 'α', 'frame="B:n43001002001;"'),
    `<x>${word(1, 'α')}</x>`,
    `${word(1, 'α')}β`,
    `<wg>${word(1, 'α')}`,
    `${word(1, 'α')}${word(1, 'α')}`,
    '',
  ])
    assert.throws(() => outlineOf(content), content);
});

for (const [id, changes] of [
  [
    'macula-greek',
    [
      ['πάντα', 'πᾶν'],
      ['λόγος 1:1!17', 'θεὸς 1:1!14'],
      ['  adv: δι', '  o: δι'],
    ],
  ],
  ['macula-hebrew', [['"A0"', '"A2"']]],
] as const)
  test(`${id} is prepared, checked and indexed; a changed record fails the check`, async () => {
    const t = instance();
    t.ctx.licences = loadLicences(
      new URL('../../collection/licences/', import.meta.url),
    );
    // The files of the other books repeat the excerpt with their own word identifiers.
    const john = new TextDecoder().decode(fixture('macula-john-excerpt.xml'));
    MODULES.get(id)!.source.inputs.forEach(({name, url}, i) => {
      const data =
        FILES[id].get(name) ?? encode(john.replaceAll('"n43', `"n${50 + i}`));
      t.web.routes.set(url!, () => new Response(data.slice()));
    });
    await t.step('register', id, {admission: ADMISSION});
    const scheme = MODULES.get(id)!.source.refscheme!;
    await t.step('scheme', undefined, {
      scheme,
      name: scheme,
      basis: 'test',
      tok: 'none',
      set: [],
    });
    for (const op of ['acquire', 'prepare', 'check', 'index'] as const)
      await t.step(op, id);
    const key = [...t.evidence.objects.keys()].find(name =>
      name.startsWith(`art/${id}/`),
    )!;
    const good = new TextDecoder().decode(t.evidence.objects.get(key)!);
    for (const [from, to] of changes) {
      assert.ok(good.includes(from), from);
      t.evidence.objects.set(key, encode(good.replace(from, to)));
      await assert.rejects(t.step('check', id, {force: true}));
    }
  });
