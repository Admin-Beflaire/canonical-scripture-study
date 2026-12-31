/** Rahlfs 1935 adapter: see spec.md in this directory. */
import {
  compareLabels,
  parseLabel,
  textKey,
} from '@css/contracts/src/data/index.ts';
import type {MapLine} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {compact} from '../../src/common/text.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import type {PreservedFields} from '../../src/checks/compare.ts';
import type {Item} from '../../src/errors.ts';
import {readFeature} from '../../src/readers/text-fabric.ts';
import {CORRECTIONS, NOTES} from './corrections.ts';
import type {Correction} from './corrections.ts';

const ID = 'rahlfs';

/** Supplied book codes that differ from the book of the native label. */
const BOOKS: Record<string, string> = {
  '1Esdr': '1Esd',
  '2Esdr': 'Ezra',
  Esth: 'EsthGr',
  TobS: 'Tob',
  TobBA: 'Tob',
  '1Mac': '1Macc',
  '2Mac': '2Macc',
  '3Mac': '3Macc',
  '4Mac': '4Macc',
  Od: 'Odes',
  PsSol: 'PssSol',
  Qoh: 'Eccl',
  Cant: 'Song',
  DanTh: 'Dan',
  SusTh: 'Sus',
  BelTh: 'Bel',
};
/** Chapter suffix of a second text supplied as a book of its own. */
const SECOND: Record<string, string> = {
  TobBA: 'BA',
  DanTh: 'Th',
  SusTh: 'Th',
  BelTh: 'Th',
};
/** Chapter suffixes of two texts supplied one after the other under one book code. */
const REPEATED: Record<string, readonly [string, string]> = {
  Judg: ['B', ''],
  Josh: ['', 'A'],
};
/** The name of each text where Rahlfs prints two. */
const TEXTS: Record<string, string> = {
  Judg: 'A text',
  JudgB: 'B text',
  JoshA: 'A text',
  Tob: 'Sinaiticus text',
  TobBA: 'Vaticanus and Alexandrinus text',
  Dan: 'Old Greek',
  DanTh: 'Theodotion',
  Sus: 'Old Greek',
  SusTh: 'Theodotion',
  Bel: 'Old Greek',
  BelTh: 'Theodotion',
};

const FEATURES = [
  'book',
  'chapter',
  'verse',
  'subverse',
  'word',
  'lex_utf8',
  'morphology',
  'strongs',
] as const;
type Features = Record<(typeof FEATURES)[number], string[]>;

interface Word {
  form: string;
  lemma: string;
  morphology: string;
  strongs: string;
  subverse: string;
  /** What corrections.ts proposes for it. */
  proposed?: Correction['to'];
}

interface Verse extends Element {
  r: string;
  text?: string;
  /** The verse printed before this one, where that is not the previous number. */
  after?: string;
  words: Word[];
  kaige?: {status: string; basis: string};
  lagarde?: string;
  /** An editorial note of our own. */
  note?: string;
  lines: MapLine[];
}

const fail = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

function input(inputs: ReadonlyMap<string, Uint8Array>, name: string) {
  const bytes = inputs.get(name);
  if (!bytes) throw new OpError('input', `Missing input ${name}`);
  return bytes;
}

function features(inputs: ReadonlyMap<string, Uint8Array>): Features {
  return Object.fromEntries(
    FEATURES.map(name => [
      name,
      readFeature(`${name}.tf`, input(inputs, `${name}.tf`)),
    ]),
  ) as Features;
}

const NUMBER = /^\d+$/;
const STRONG = /^G\d{1,4}$/;
const MORPHOLOGY = /^[A-Z0-9]+(?:[.+/ ][A-Z0-9]+)*$/;

function word(f: Features, node: number): Word {
  const value = {
    form: f.word[node],
    lemma: f.lex_utf8[node] ?? '',
    morphology: f.morphology[node] ?? '',
    strongs: f.strongs[node] ?? '',
    subverse: f.subverse[node] ?? '',
  };
  if (
    !value.form ||
    !value.lemma ||
    /\s/u.test(value.form + value.lemma) ||
    !MORPHOLOGY.test(value.morphology) ||
    (value.strongs && !STRONG.test(value.strongs))
  )
    throw fail(
      'Word features outside the layout',
      `node ${node}`,
      JSON.stringify(value),
    );
  return value;
}

const composed = (text: string) => text.normalize('NFC');
const letters = (form: string) =>
  form.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς$/, 'σ');
const BY_LEMMA = new Map<string, Correction[]>();
for (const correction of CORRECTIONS) {
  const key = composed(correction.lemma);
  BY_LEMMA.set(key, [...(BY_LEMMA.get(key) ?? []), correction]);
}

/** The word with the values that corrections.ts proposes for it. */
function corrected(value: Word, label: string): Word {
  const found = BY_LEMMA.get(composed(value.lemma))?.find(
    ({form, morphology, at}) =>
      (!form || form.test(letters(value.form))) &&
      (!morphology || morphology.test(value.morphology)) &&
      (!at || at.test(label)),
  );
  return found ? {...value, proposed: found.to} : value;
}

/**
 * The verses in the supplied word order. A verse number that returns after
 * its verse ended starts the second text of a book that has one.
 */
function verses(f: Features): Verse[] {
  const result = new Map<string, Verse>();
  let previous = '';
  let current: Verse | undefined;
  let text: 0 | 1 = 0;
  for (let node = 1; node < f.word.length; node++) {
    const [code, chapter, verse] = [
      f.book[node],
      f.chapter[node],
      f.verse[node],
    ];
    const place = `${code}.${chapter}.${verse}`;
    if (!current || place !== previous) {
      if (!code || !NUMBER.test(chapter) || !NUMBER.test(verse))
        throw fail('Word without a reference', `node ${node}`, place);
      if (!previous.startsWith(`${code}.`)) text = 0;
      const book = BOOKS[code] ?? code;
      const label = (suffix: string) => `${book}.${chapter}${suffix}.${verse}`;
      const pair = REPEATED[code];
      if (pair && result.has(label(pair[text]))) text = 1;
      const suffix = SECOND[code] ?? pair?.[text] ?? '';
      const r = label(suffix);
      if (result.has(r))
        throw fail('Verse supplied in two places', `node ${node}`, r);
      current = {
        object: `${book}.${chapter}${suffix}`,
        at: `node ${node}`,
        r,
        text: TEXTS[book + suffix],
        note: NOTES[r],
        words: [],
        lines: [],
      };
      result.set(r, current);
      previous = place;
    }
    current.words.push(corrected(word(f, node), current.r));
  }
  return [...result.values()];
}

/**
 * Evidence objects hold their verses in number order, so the few verses that
 * Rahlfs prints in another order keep the verse printed before them.
 */
function numbered(printed: readonly Verse[]): Verse[] {
  const texts = new Map<string, Verse[]>();
  for (const verse of printed) {
    const {book, chapter} = parseLabel(verse.r);
    const key = book + chapter.replace(/^\d+/, '');
    if (!texts.has(key)) texts.set(key, []);
    texts.get(key)!.push(verse);
  }
  return [...texts.values()].flatMap(list => {
    const before = new Map(list.map((verse, i) => [verse, list[i - 1]?.r]));
    const sorted = [...list].sort((a, b) => compareLabels(a.r, b.r));
    for (const [i, verse] of sorted.entries())
      if (before.get(verse) !== sorted[i - 1]?.r)
        verse.after = before.get(verse);
    return sorted;
  });
}

/** The records of an enrichment file, each with its line for a diagnosis. */
function lines<T>(
  inputs: ReadonlyMap<string, Uint8Array>,
  name: string,
): [T, string][] {
  return new TextDecoder('utf-8', {fatal: true})
    .decode(input(inputs, name))
    .split('\n')
    .filter(Boolean)
    .map((line, i) => [JSON.parse(line) as T, `${name}:${i + 1}`]);
}

function addKaige(
  list: readonly Verse[],
  inputs: ReadonlyMap<string, Uint8Array>,
): void {
  const position = new Map(list.map((verse, i) => [verse.r, i]));
  for (const [range, at] of lines<{
    from: string;
    to: string;
    status: string;
    basis: string;
  }>(inputs, 'kaige.ndjson')) {
    const from = position.get(range.from) ?? -1;
    const to = position.get(range.to) ?? -1;
    if (
      from < 0 ||
      to < from ||
      !['operative', 'boundary'].includes(range.status) ||
      !range.basis
    )
      throw fail('Invalid kaige range', at, `${range.from}-${range.to}`);
    for (const verse of list.slice(from, to + 1)) {
      if (verse.kaige) throw fail('Overlapping kaige ranges', at, verse.r);
      verse.kaige = {status: range.status, basis: range.basis};
    }
  }
}

function addLagarde(
  byLabel: ReadonlyMap<string, Verse>,
  inputs: ReadonlyMap<string, Uint8Array>,
): void {
  for (const [{r, b}, at] of lines<{r: string; b: string}>(
    inputs,
    'lagarde.ndjson',
  )) {
    const verse = byLabel.get(r);
    if (!verse?.kaige || verse.lagarde || !b)
      throw fail('Lagarde note without one kaige verse', at, r);
    verse.lagarde = b;
  }
}

/** Fragments of a verse follow each other and together hold all its words. */
function checkFragments(verse: Verse): void {
  if (verse.lines.length === 1 && verse.lines[0].i === undefined) return;
  let end = 0;
  for (const [k, {i, nw}] of verse.lines.entries()) {
    if (i !== k + 1 || nw?.[0] !== end || nw[1] <= end)
      throw fail('Correspondences do not divide the verse', verse.at, verse.r);
    end = nw[1];
  }
  if (end !== verse.words.length)
    throw fail('Correspondences do not hold the verse', verse.at, verse.r);
}

function addCorrespondences(
  byLabel: ReadonlyMap<string, Verse>,
  inputs: ReadonlyMap<string, Uint8Array>,
): void {
  const touched = new Set<Verse>();
  for (const [line, at] of lines<MapLine>(inputs, 'correspondences.ndjson')) {
    const verse = byLabel.get(line.n);
    if (!verse || line.r === undefined)
      throw fail('Correspondence without a supplied verse', at, line.n);
    verse.lines.push(line);
    touched.add(verse);
  }
  for (const verse of touched) checkFragments(verse);
}

/** Identifiers hold no spaces; `.` between part of speech and parsing is `-`, as in TAGNT. */
const morphology = (code: string) =>
  `morph-grk:${code.replaceAll('.', '-').replaceAll(' ', '_')}`;
const strong = (tag: string) => `strong:G${tag.slice(1).padStart(4, '0')}`;

const record = (w: Word): Rec =>
  compact({
    t: w.form,
    lem: w.lemma,
    l: w.strongs ? [strong(w.strongs)] : undefined,
    m: morphology(w.morphology),
    sub: w.subverse,
  });

/** The rule an operative kaige note carries, so that the record alone does not mislead. */
const USE_ALTERNATIVE =
  '. For the older Greek, use the alternative text where there is one.';

/** The `cor` notes of a word: one for each value that is proposed and differs. */
function corrections(w: Word, at: number): Rec[] {
  if (!w.proposed) return [];
  const {form = w.form, lemma = w.lemma, strongs = w.strongs} = w.proposed;
  const {morphology: parsing = w.morphology} = w.proposed;
  const note = (f: string, b: string, x: unknown): Rec => ({
    t: 'cor',
    b,
    at,
    f,
    x,
    by: 'CSS',
  });
  return [
    ...(form === w.form ? [] : [note('t', 'Damaged word.', form)]),
    ...(lemma === w.lemma ? [] : [note('lem', 'Dictionary form.', lemma)]),
    ...(strongs === w.strongs
      ? []
      : [note('l', 'Number.', strongs ? [strong(strongs)] : [])]),
    ...(parsing === w.morphology
      ? []
      : [note('m', 'Parsing.', morphology(parsing))]),
  ];
}

function notes({kaige, lagarde, note, words}: Verse): Rec[] {
  return [
    ...(kaige
      ? [
          {
            t: 'ed',
            b: `Kaige, ${kaige.status} range (${kaige.basis})${kaige.status === 'operative' ? USE_ALTERNATIVE : ''}`,
            by: 'CSS-kaige',
          },
        ]
      : []),
    ...(lagarde ? [{t: 'ed', b: lagarde, by: 'CSS-Lagarde'}] : []),
    ...(note ? [{t: 'ed', b: note, by: 'CSS'}] : []),
    ...words.flatMap(corrections),
  ];
}

function map(elements: readonly Element[]): Mapped[] {
  return [...groupObjects(elements as Verse[], v => textKey(ID, v.object))].map(
    ([key, group]) => ({
      key,
      records: group.map(verse => ({
        form: 'verse' as const,
        record: compact({
          r: verse.r,
          w: verse.words.map(record),
          n: notes(verse),
          text: verse.text,
          after: verse.after,
        }),
      })),
    }),
  );
}

/** The supplied values of one word, restated for the comparison. */
function wordFields(w: Word) {
  const number = /^G(\d+)$/.exec(w.strongs)?.[1];
  return [
    ['t', w.form],
    ['lem', w.lemma],
    ['l', number && [`strong:G${('000' + number).slice(-4)}`]],
    [
      'm',
      'morph-grk:' + w.morphology.split('.').join('-').split(' ').join('_'),
    ],
    ['sub', w.subverse],
  ] as const;
}

function verseNotes(verse: Verse): Rec[] {
  const result: Rec[] = [];
  if (verse.kaige)
    result.push({
      t: 'ed',
      b:
        'Kaige, ' +
        verse.kaige.status +
        ' range (' +
        verse.kaige.basis +
        (verse.kaige.status === 'operative'
          ? '). For the older Greek, use the alternative text where there is one.'
          : ')'),
      by: 'CSS-kaige',
    });
  if (verse.lagarde !== undefined)
    result.push({t: 'ed', b: verse.lagarde, by: 'CSS-Lagarde'});
  if (verse.note !== undefined)
    result.push({t: 'ed', b: verse.note, by: 'CSS'});
  for (const [at, w] of verse.words.entries()) {
    const supplied = new Map<string, unknown>(wordFields(w));
    const proposed = new Map<string, unknown>(
      wordFields({...w, ...w.proposed}),
    );
    for (const [f, b] of [
      ['t', 'Damaged word.'],
      ['lem', 'Dictionary form.'],
      ['l', 'Number.'],
      ['m', 'Parsing.'],
    ])
      if (JSON.stringify(proposed.get(f)) !== JSON.stringify(supplied.get(f)))
        result.push({t: 'cor', b, at, f, x: proposed.get(f) || [], by: 'CSS'});
  }
  return result;
}

function checkVerse(
  verse: Verse,
  stored: Rec,
  items: Item[],
  preserved?: PreservedFields,
): void {
  const words = Array.isArray(stored.w) ? (stored.w as Rec[]) : [];
  if (words.length !== verse.words.length)
    items.push({
      at: verse.r,
      detail: `${words.length} words stored, ${verse.words.length} supplied`,
    });
  const fields = [
    ['r', verse.r],
    ['w', words],
    ['n', verseNotes(verse)],
    ['text', verse.text],
    ['after', verse.after],
  ] as const;
  compareFields(
    stored,
    fieldsWithPreserved(stored, fields, preserved),
    verse.r,
    items,
  );
  for (let i = 0; i < Math.min(words.length, verse.words.length); i++) {
    const at = `${verse.r}.${i}`;
    if (!words[i] || typeof words[i] !== 'object')
      items.push({at, detail: 'Stored word is not a record'});
    else
      compareFields(
        words[i],
        fieldsWithPreserved(
          words[i],
          wordFields(verse.words[i]),
          preserved,
          'sub',
        ),
        at,
        items,
      );
  }
}

/** The verses with their correspondences, without the added notes. */
export function readSeptuagint(
  inputs: ReadonlyMap<string, Uint8Array>,
): Verse[] {
  const list = numbered(verses(features(inputs)));
  addCorrespondences(new Map(list.map(verse => [verse.r, verse])), inputs);
  return list;
}

export const adapter: Adapter = {
  read: inputs => {
    const list = readSeptuagint(inputs);
    addKaige(list, inputs);
    addLagarde(new Map(list.map(verse => [verse.r, verse])), inputs);
    return list;
  },
  map,
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Verse[], v => textKey(ID, v.object)),
      stored,
      (verse, actual, items) =>
        checkVerse(verse, actual, items, options?.preserved),
    ),
  correspondences: elements =>
    (elements as Verse[])
      .flatMap(verse => verse.lines)
      .sort(
        (a, b) =>
          compareLabels(a.r ?? a.n, b.r ?? b.n) ||
          compareLabels(a.n, b.n) ||
          (a.i ?? 0) - (b.i ?? 0),
      ),
};
