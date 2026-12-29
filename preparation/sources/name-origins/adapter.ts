/**
 * The Hebrew names of the Bible: the words each is built from, after the
 * derivations of Strong's dictionary, and the verses where the text itself
 * gives or explains it, found by a fixed rule in TAHOT. See spec.md in this
 * directory.
 */
import {articleKey, compareLabels} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import {text} from '../../src/common/keys.ts';
import {compact} from '../../src/common/text.ts';
import {
  readTagged,
  TAHOT_HEADER,
  verses,
  type WordRow,
} from '../../src/readers/step-tagged.ts';

const DICTIONARY = 'hebrew-strong.xml';
const INDEX = 'lexical-index.xml';
const GREEK = 'tbesg.txt';

const ENTRY = /<entry id="H(\d+)">(.*?)<\/entry>/gs;
const WORD = /<w\b[^>]*\bpos="([^"]*)"[^>]*>([^<]+)<\/w>/;
const SOURCE = /<source>(.*?)<\/source>/s;
const MEANING = /<meaning>(.*?)<\/meaning>/s;
const DOUBT =
  /\b(?:probably|perhaps|apparently|uncertain|unused|foreign|doubtful)\b/;

/** `name` in Hebrew, and `call`. */
const [SHEM, QARA] = [8034, 7121];
/** `bear` and `say`. */
const [YALAD, AMAR] = [3205, 559];
/** A god whose name people call on. */
const BAAL = 1168;
/** Words too common to show that a verse plays on a name: kin, God and His name, be, say, that and the like. */
const COMMON = new Set([
  1,
  136,
  251,
  269,
  410,
  413,
  430,
  517,
  559,
  776,
  802,
  853,
  1004,
  BAAL,
  1121,
  1323,
  1730,
  1961,
  3050,
  3068,
  3069,
  3117,
  3205,
  3588,
  4725,
  5921,
  5971,
  QARA,
  SHEM,
]);
/** The name of God: people call on it everywhere, so the rule does not find where He explains it. Set by hand. */
const YAHWEH = [3068, 3069];
const EXPLAINED = ['Exod.3.14', 'Exod.3.15'];
/** A word in more verses than this stands beside a name by chance. */
const FREQUENT = 200;
/** Names that people call on: the rule would take that for giving the name. */
const CALLED_ON = new Set([...YAHWEH, BAAL]);
/** Verses kept for one name: the best, and one more that is as good. */
const MOST = 2;

interface Derived {
  pos: string;
  word: string;
  /** What the dictionary says the word means, without its markup. */
  meaning?: string;
  from: number[];
  doubt: boolean;
}

interface Part {
  number: number;
  word: string;
  def?: string;
  meaning?: string;
}

interface Name extends Element {
  number: number;
  word: string;
  parts: Part[];
  doubt: boolean;
  greek: string[];
  verses: string[];
}

/** A word that is only a name. */
const isName = (entry?: Derived) => /^n-pr\b/.test(entry?.pos ?? '');

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

const strong = (letter: 'G' | 'H', number: number) =>
  `strong:${letter}${String(number).padStart(4, '0')}`;

/** Every dictionary entry with the entries it is derived from. */
function readDictionary(bytes: Uint8Array): Map<number, Derived> {
  const xml = text(bytes);
  const entries = new Map<number, Derived>();
  for (const [, id, body] of xml.matchAll(ENTRY)) {
    const word = WORD.exec(body);
    const source = SOURCE.exec(body)?.[1] ?? '';
    if (!word || entries.has(Number(id)))
      throw spec('Entry outside the declared layout', DICTIONARY, `H${id}`);
    entries.set(Number(id), {
      pos: word[1],
      word: word[2],
      meaning:
        MEANING.exec(body)?.[1]
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .trim() || undefined,
      from: [
        ...new Set(
          [...source.matchAll(/\bsrc="H(\d+)"/g)].map(([, n]) => Number(n)),
        ),
      ],
      doubt: DOUBT.test(source),
    });
  }
  if (!entries.size || entries.size !== xml.split('<entry ').length - 1)
    throw spec('Input is not the declared XML file', DICTIONARY, 'entries');
  return entries;
}

/** The brief definitions of the Lexical Index by Strong's number; that of a proper name only where there is no other. */
function readDefinitions(bytes: Uint8Array): Map<number, string> {
  const definitions = new Map<number, Set<string>>();
  const names = new Map<number, string>();
  for (const [, pos, def, tag] of text(bytes).matchAll(
    /<pos>([^<]*)<\/pos>\s*<def>([^<]*)<\/def>\s*<xref([^>]*)\/>/g,
  )) {
    const number = Number(/\bstrong="(\d+)"/.exec(tag)?.[1]);
    if (!number || !def.trim()) continue;
    if (pos.startsWith('Np')) {
      names.set(number, def.trim());
      continue;
    }
    if (!definitions.has(number)) definitions.set(number, new Set());
    definitions.get(number)!.add(def.trim());
  }
  if (!definitions.size)
    throw spec('Index has no definitions', INDEX, 'pos, def and xref');
  return new Map([
    ...names,
    ...[...definitions].map(([n, defs]): [number, string] => [
      n,
      [...defs].join('; '),
    ]),
  ]);
}

/** The Greek forms of Hebrew names: rows of the Greek lexicon that name a Hebrew number. */
function readGreek(bytes: Uint8Array): Map<number, string[]> {
  const forms = new Map<number, string[]>();
  for (const line of text(bytes).split('\n')) {
    const [native, relation = '', target = ''] = line.split('\t');
    const hebrew = /^H(\d{4})[A-Za-z]?/.exec(target.trim());
    if (!/^G\d{4}$/.test(native) || !hebrew) continue;
    if (!/\bthe Greek of\b|\ba Spelling of\b/.test(relation)) continue;
    const number = Number(hebrew[1]);
    const key = `strong:${native}`;
    forms.set(number, [...new Set([...(forms.get(number) ?? []), key])]);
  }
  return forms;
}

/** The words a name is built from; of a name inside it, the words of that name. */
function partsOf(
  dictionary: ReadonlyMap<number, Derived>,
  number: number,
  within: readonly number[] = [],
): number[] {
  return [
    ...new Set(
      (dictionary.get(number)?.from ?? []).flatMap(n => {
        if (within.includes(n)) return [];
        const inner =
          isName(dictionary.get(n)) && !COMMON.has(n)
            ? partsOf(dictionary, n, [...within, number])
            : [];
        return inner.length ? inner : [n];
      }),
    ),
  ];
}

/** The entries a word goes back to, step by step. */
function originsOf(dictionary: ReadonlyMap<number, Derived>, number: number) {
  const found = new Set<number>();
  const left = [...(dictionary.get(number)?.from ?? [])];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    if (found.has(next)) continue;
    found.add(next);
    left.push(...(dictionary.get(next)?.from ?? []));
  }
  return found;
}

interface Tagged {
  at: number;
  number: number;
  name: boolean;
}

/** The numbers of a verse's words, without prefixes and suffixes (H9000 and up). */
const tagged = (
  rows: readonly WordRow[],
  dictionary: ReadonlyMap<number, Derived>,
): Tagged[] =>
  rows.flatMap((row, at) =>
    [...row.cells[3].matchAll(/H(\d{4})/g)]
      .map(([, n]) => Number(n))
      .filter(number => number < 9000)
      .map(number => ({
        at,
        number,
        name: /Np/.test(row.cells[4]) || isName(dictionary.get(number)),
      })),
  );

/** What a verse that gives a name counts, and one that explains it too. */
const [GIVES, EXPLAINS] = [3, 5];

/** Whether someone calls by this name: `call X`, `call me X`. */
const isCalled = (words: readonly Tagged[], number: number) =>
  words.some(
    word =>
      word.number === number &&
      words.some(
        ({at, number: n}) => n === QARA && word.at > at && word.at - at <= 3,
      ),
  );

/**
 * How well a verse gives or explains a name; 0 when it does not. It does when
 * someone calls the name (`call … name … X`), when the name stands beside
 * `name` and a word of its own origin, or when someone calls it by such a word.
 */
function naming(
  words: readonly Tagged[],
  number: number,
  dictionary: ReadonlyMap<number, Derived>,
  origins: ReadonlySet<number>,
  frequent: ReadonlySet<number>,
): number {
  const places = (n: number) =>
    words.filter(word => word.number === n).map(({at}) => at);
  const [own, shem, qara] = [number, SHEM, QARA].map(places);
  const others = [...new Set(words.map(word => word.number))].filter(
    n => n !== number && !COMMON.has(n),
  );
  const related = (n: number) =>
    origins.has(n) ||
    (dictionary.get(n)?.from.some(root => origins.has(root)) ?? false);
  const played = others.some(related);
  const near = (from: number, to: number, by: readonly number[]) =>
    own.some(p => by.some(q => p - q >= from && p - q <= to));
  // The first name after `name` is the one given; the second where it follows
  // the first directly, which is then whose name it is (Joseph,
  // Zaphenath-paaneah), or is made after it (Shemer, Samaria).
  const first = (q: number) => {
    const [next, second] = words.filter(({at, name}) => name && at > q);
    if (!next || next.number === number) return !!next;
    return (
      (second?.number === number && second.at === next.at + 1) ||
      [...originsOf(dictionary, next.number)].some(o => origins.has(o))
    );
  };
  const given =
    near(1, 4, played ? shem : shem.filter(first)) &&
    shem.some(q => qara.some(c => c < q && q - c <= 3));
  const beside = near(-3, 4, shem) && played;
  const called = isCalled(words, number) && played;
  if (given || beside || called)
    return GIVES + (given ? 2 : 0) + (played ? EXPLAINS - GIVES : 0);
  // Said at a birth without naming it, or played on in the next words.
  const born = near(1, 3, places(YALAD)) && places(AMAR).length > 0 && played;
  const close = near(
    -3,
    3,
    words
      .filter(
        word =>
          !word.name &&
          word.number !== number &&
          !COMMON.has(word.number) &&
          !frequent.has(word.number) &&
          related(word.number),
      )
      .map(({at}) => at),
  );
  return born ? 2 : close ? 1 : 0;
}

function namingVerses(
  dictionary: ReadonlyMap<number, Derived>,
  rows: readonly WordRow[],
): Map<number, string[]> {
  const found = new Map<number, {r: string; score: number}[]>();
  const origins = new Map<number, Set<number>>();
  const all = [...verses(rows)].map(([r, verse]) => ({
    r,
    words: tagged(verse, dictionary),
  }));
  const counts = new Map<number, number>();
  for (const {words} of all)
    for (const n of new Set(words.map(({number}) => number)))
      counts.set(n, (counts.get(n) ?? 0) + 1);
  const frequent = new Set(
    [...counts].flatMap(([n, count]) => (count > FREQUENT ? [n] : [])),
  );
  const note = (number: number, r: string, score: number) =>
    found.set(number, [...(found.get(number) ?? []), {r, score}]);
  for (const {r, words} of all) {
    let explained = false;
    const names = words
      .filter(word => word.name && !CALLED_ON.has(word.number))
      .map(({number}) => number);
    const left: number[] = [];
    for (const number of new Set(names)) {
      if (!origins.has(number)) {
        const own = originsOf(dictionary, number);
        COMMON.forEach(n => own.delete(n));
        origins.set(number, own);
      }
      const score = naming(
        words,
        number,
        dictionary,
        origins.get(number)!,
        frequent,
      );
      if (score) note(number, r, score);
      else left.push(number);
      explained ||= score >= EXPLAINS;
    }
    // One name is given for another: `call me not X, call me Y`.
    if (explained && words.filter(({number}) => number === QARA).length > 1)
      for (const number of left)
        if (isCalled(words, number)) note(number, r, EXPLAINS);
  }
  return new Map(
    [...found].map(([number, places]) => [
      number,
      places
        .sort((a, b) => b.score - a.score || compareLabels(a.r, b.r))
        .filter(({score}) => score === places[0].score)
        .slice(0, MOST)
        .map(({r}) => r),
    ]),
  );
}

function read(inputs: ReadonlyMap<string, Uint8Array>): Name[] {
  const dictionary = readDictionary(inputs.get(DICTIONARY)!);
  const definitions = readDefinitions(inputs.get(INDEX)!);
  const greek = readGreek(inputs.get(GREEK)!);
  const rows = [...inputs]
    .filter(([name]) => name.startsWith('tahot-'))
    .flatMap(([name, bytes]) => readTagged(name, bytes, TAHOT_HEADER));
  const places = namingVerses(dictionary, rows);
  YAHWEH.forEach(number => places.set(number, EXPLAINED));
  if (places.size < 2 || !greek.size)
    throw spec('Inputs give no names', 'tahot, tbesg', 'verses or Greek forms');
  return [...dictionary]
    .filter(([number, {pos}]) => /\bn-pr\b/.test(pos) && number < 9000)
    .map(([number, {word, doubt}]) => ({
      object: `H${Math.floor(number / 1000)}`,
      at: `${DICTIONARY}:H${number}`,
      number,
      word,
      parts: partsOf(dictionary, number).flatMap(n => {
        const part = dictionary.get(n);
        return part
          ? [
              {
                number: n,
                word: part.word,
                def: definitions.get(n),
                // Of a name inside a name its explanation is left out too.
                meaning: /\bn-pr\b/.test(part.pos) ? undefined : part.meaning,
              },
            ]
          : [];
      }),
      doubt,
      greek: greek.get(number) ?? [],
      verses: places.get(number) ?? [],
    }))
    .filter(name => name.parts.length || name.verses.length);
}

const article = (name: Name): Rec =>
  compact({
    id: strong('H', name.number),
    k: name.greek,
    h: name.word,
    // The stored form puts the fields of one source after the common ones.
    by: 'CSS',
    of: name.parts.map(({number, word, def, meaning}) =>
      compact({k: strong('H', number), w: word, def, strong: meaning}),
    ),
    doubt: name.doubt ? 1 : undefined,
    at: name.verses.map(r => `heb-mt:${r}`),
  });

/** The stored fields as the supplied values require them. */
const fields = (name: Name) =>
  [
    ['id', `strong:H${String(10_000 + name.number).slice(1)}`],
    ['k', name.greek],
    ['h', name.word],
    ['by', 'CSS'],
    [
      'of',
      name.parts.map(({number, word, def, meaning}) => ({
        k: `strong:H${String(10_000 + number).slice(1)}`,
        w: word,
        ...(def ? {def} : {}),
        ...(meaning ? {strong: meaning} : {}),
      })),
    ],
    ['doubt', name.doubt ? 1 : undefined],
    ['at', name.verses.map(r => 'heb-mt:' + r)],
  ] as const;

const key = (row: Element) => articleKey('name-origins', row.object);

export const adapter: Adapter = {
  read,
  map: elements =>
    [...groupObjects(elements as Name[], key)].map(
      ([object, rows]): Mapped => ({
        key: object,
        records: rows.map(row => ({form: 'article', record: article(row)})),
      }),
    ),
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Name[], key),
      stored,
      (row, record, items) =>
        compareFields(
          record,
          fieldsWithPreserved(record, fields(row), options?.preserved, 'by'),
          row.at,
          items,
        ),
    ),
};
