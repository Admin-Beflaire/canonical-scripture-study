/**
 * Echoes within the Hebrew Bible and within the Greek New Testament: passages
 * in which several of the same less common words return together, found by a
 * fixed rule in TAHOT and TAGNT. See spec.md in this directory.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Reference} from '@css/contracts/src/data/index.ts';
import {labelText, verseRange} from '../../src/common/pairs.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import type {Adapter, Element, Mapped} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  readTagged,
  TAGNT_HEADER,
  TAHOT_HEADER,
  verses,
  type WordRow,
} from '../../src/readers/step-tagged.ts';

/** Verses in a piece; every verse begins one. */
const PIECE = 4;
/** Verses of another passage read as one place. */
const PLACE = 12;
/** Verses on both sides of a verse that are its own surroundings. */
const NEAR = 30;
/** Two words that stand together in more verses than a text's `phrase` are a fixed phrase; this many words still count. */
const MANY = 3;
/** A word heard before in the same two places counts for this part. */
const AGAIN = 0.3;
/** Places kept for one piece. */
const KEPT = 10;
/** The words of one verse that are compared, the rarest first: the bits of a number. */
const BITS = 30;

interface Verse {
  book: string;
  /** Its first and last label in the NRSVA list. */
  first: string;
  last: string;
  /** Its content words by number, each with its dictionary form. */
  words: Map<number, string>;
}

/** Another verse that shares words with one of the piece. */
interface Match {
  verse: number;
  score: number;
  words: number[];
}

/** A place that echoes a piece: for each verse of the piece its best match there. */
interface Echo {
  score: number;
  /** [verse of the piece, verse there, shared words]. */
  pairs: [number, number, number[]][];
}

/** One text, compared with itself. */
interface Text {
  /** The start of its input names, and its column heading. */
  name: string;
  header: string;
  words(rows: readonly WordRow[]): Map<number, string>;
  /** A word in this many verses is too common to be heard again. */
  common: number;
  phrase: number;
  /** The least that a place must score. */
  least: number;
}

const HEBREW_CONTENT = /^(?:N|V|A[a-z]|D$)/;
const DIVINE = 3068;

function hebrewWords(rows: readonly WordRow[]): Map<number, string> {
  const words = new Map<number, string>();
  for (const {cells} of rows) {
    const grammar = cells[4].replace(/^[HA]/, '').split('/');
    const forms = new Map(
      [...cells[10].matchAll(/H(\d{4})[A-Za-z]?=([^=}]+)/g)].map(
        ([, n, form]) => [Number(n), form],
      ),
    );
    cells[3].split(/[/\\]/).forEach((tag, i) => {
      const number = Number(/H(\d{4})/.exec(tag)?.[1]);
      // From H9000 on come prefixes, suffixes and signs.
      if (!number || number >= 9000 || number === DIVINE) return;
      if (HEBREW_CONTENT.test(grammar[i] ?? ''))
        words.set(number, forms.get(number) ?? '');
    });
  }
  return words;
}

const BE = 'εἰμί'.normalize('NFC');
const GREEK_CONTENT = /^(?:N|V|A|ADV)(?:-|$)/;

/** The words of the critical text: those only in other editions have no `N` in their type. */
function greekWords(rows: readonly WordRow[]): Map<number, string> {
  const words = new Map<number, string>();
  for (const {type, cells} of rows) {
    const form = cells[3].split(/[=,]/)[0].trim();
    // `be` has a number for some of its forms.
    if (!type.includes('N') || form.normalize('NFC') === BE) continue;
    for (const [, n, grammar] of cells[2].matchAll(/G(\d{4})[A-Za-z]?=(\S+)/g))
      if (GREEK_CONTENT.test(grammar)) words.set(Number(n), form);
  }
  return words;
}

const TEXTS: readonly Text[] = [
  {
    name: 'tahot',
    header: TAHOT_HEADER,
    words: hebrewWords,
    common: 1000,
    phrase: 400,
    least: 50,
  },
  {
    name: 'tagnt',
    header: TAGNT_HEADER,
    words: greekWords,
    common: 345,
    phrase: 135,
    least: 40,
  },
];

function readVerses(
  text: Text,
  inputs: ReadonlyMap<string, Uint8Array>,
): Verse[] {
  const rows = [...inputs]
    .filter(([name]) => name.startsWith(text.name))
    .flatMap(([name, bytes]) => readTagged(name, bytes, text.header));
  const read: Verse[] = [];
  for (const [label, all] of verses(rows)) {
    // The heading of a psalm has verse 0: the same few words in all of them.
    const own = all.filter(({eng}) => !eng.endsWith('.0'));
    if (!own.length) continue;
    const words = text.words(own);
    const [first, last] = [own[0].eng, own.at(-1)!.eng];
    const before = read.at(-1);
    if (before?.first === first) {
      // Two Hebrew verses that are one here (1 Samuel 20:42).
      before.last = last;
      words.forEach((form, word) => before.words.set(word, form));
    } else read.push({book: label.split('.')[0], first, last, words});
  }
  return read;
}

/** Where each word stands, and how rare it is. */
class Words {
  readonly #places = new Map<number, number[]>();
  readonly #total: number;
  readonly text: Text;

  constructor(all: readonly Verse[], text: Text) {
    this.text = text;
    this.#total = all.length;
    all.forEach(({words}, i) => {
      for (const word of words.keys()) {
        if (!this.#places.has(word)) this.#places.set(word, []);
        this.#places.get(word)!.push(i);
      }
    });
  }

  places(word: number): readonly number[] {
    return this.#places.get(word)!;
  }

  rarity(verses: number): number {
    return Math.log(this.#total / Math.max(1, verses));
  }

  weight(word: number): number {
    return this.rarity(this.places(word).length);
  }
}

/** What a set of shared words is worth: how rare they are together, and how many. */
function worth(
  set: number,
  sets: ReadonlyMap<number, number>,
  words: readonly number[],
  index: Words,
) {
  const shared = words.filter((_, bit) => (set >>> bit) & 1);
  let together = 0;
  for (const [other, count] of sets)
    if ((other & set) === set) together += count;
  const score =
    together > index.text.phrase && shared.length < MANY
      ? 0
      : Math.min(
          index.rarity(together - 1),
          shared.reduce((sum, word) => sum + index.weight(word), 0),
        ) **
          2 *
        shared.length;
  return {shared, score};
}

/** Every verse outside its surroundings that shares words with this one, by verse. */
function matchesOf(at: number, all: readonly Verse[], index: Words): Match[] {
  const words = [...all[at].words.keys()]
    .filter(word => index.places(word).length < index.text.common)
    .sort((a, b) => index.places(a).length - index.places(b).length || a - b)
    .slice(0, BITS);
  const shares = new Map<number, number>();
  words.forEach((word, bit) => {
    for (const verse of index.places(word))
      shares.set(verse, (shares.get(verse) ?? 0) | (1 << bit));
  });
  const sets = new Map<number, number>();
  for (const [verse, set] of shares)
    if (set & (set - 1)) sets.set(set, (sets.get(set) ?? 0) + 1);
    else shares.delete(verse);
  const worths = new Map(
    [...sets.keys()].map(set => [set, worth(set, sets, words, index)]),
  );
  return [...shares]
    .flatMap(([verse, set]) => {
      const {score, shared} = worths.get(set)!;
      const near =
        all[verse].book === all[at].book && Math.abs(verse - at) <= NEAR;
      // A long verse shares words more easily.
      const length = Math.max(5, all[verse].words.size);
      return near || !score
        ? []
        : [{verse, score: score / Math.sqrt(length), words: shared}];
    })
    .sort((a, b) => a.verse - b.verse);
}

/** The matches of one place together, a word that returns counting less. */
function together(best: ReadonlyMap<number, Match>, index: Words): Echo {
  const heard = new Set<number>();
  let score = 0;
  const pairs = [...best]
    .sort(([a, x], [b, y]) => y.score - x.score || a - b)
    .map(([at, match]): Echo['pairs'][number] => {
      let [fresh, whole] = [0, 0];
      for (const word of match.words) {
        const weight = index.weight(word) ** 2;
        whole += weight;
        fresh += heard.has(word) ? weight * AGAIN : weight;
        heard.add(word);
      }
      score += (match.score * fresh) / whole;
      return [at, match.verse, match.words];
    });
  return {score, pairs};
}

/** The places that echo a piece most, none overlapping another. */
function echoesOf(
  piece: readonly number[],
  matches: readonly Match[][],
  all: readonly Verse[],
  index: Words,
): Echo[] {
  const found = piece
    .flatMap(at => matches[at].map(match => ({at, match})))
    .sort((a, b) => a.match.verse - b.match.verse || a.at - b.at);
  const echoes: (Echo & {start: number})[] = [];
  found.forEach(({match: {verse: start}}, i) => {
    if (i && found[i - 1].match.verse === start) return;
    const best = new Map<number, Match>();
    for (let j = i; j < found.length; j++) {
      const {at, match} = found[j];
      if (match.verse - start >= PLACE) break;
      if (all[match.verse].book !== all[start].book) break;
      if ((best.get(at)?.score ?? 0) < match.score) best.set(at, match);
    }
    const echo = together(best, index);
    if (echo.score >= index.text.least) echoes.push({...echo, start});
  });
  const kept: typeof echoes = [];
  for (const echo of echoes.sort(
    (a, b) => b.score - a.score || a.start - b.start,
  )) {
    if (kept.length === KEPT) break;
    if (kept.every(({start}) => Math.abs(start - echo.start) >= PLACE))
      kept.push(echo);
  }
  return kept;
}

/** An echo between two places; the earlier one is `a`. */
interface Found {
  score: number;
  a: [number, number];
  b: [number, number];
  pairs: Echo['pairs'];
}

const span = (verses: readonly number[]): [number, number] => [
  Math.min(...verses),
  Math.max(...verses),
];

const overlap = (x: readonly [number, number], y: readonly [number, number]) =>
  x[0] <= y[1] && y[0] <= x[1];

function ordered({score, pairs}: Echo): Found {
  const turned = pairs[0][0] > pairs[0][1];
  const both = pairs
    .map(([x, y, words]): Echo['pairs'][number] =>
      turned ? [y, x, words] : [x, y, words],
    )
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return {
    score,
    a: span(both.map(([x]) => x)),
    b: span(both.map(([, y]) => y)),
    pairs: both,
  };
}

/** Of echoes between the same two places only the strongest. */
function strongest(echoes: readonly Found[]): Found[] {
  const kept = new Map<string, Found[]>();
  // Places in neighbouring blocks may still overlap.
  const block = (verse: number) => Math.floor(verse / PLACE);
  const taken = (echo: Found, i: number, j: number) =>
    [i - 1, i, i + 1].some(x =>
      [j - 1, j, j + 1].some(y =>
        kept
          .get(`${x} ${y}`)
          ?.some(({a, b}) => overlap(a, echo.a) && overlap(b, echo.b)),
      ),
    );
  return echoes
    .toSorted((x, y) => y.score - x.score || x.a[0] - y.a[0] || x.b[0] - y.b[0])
    .filter(echo => {
      const [i, j] = [block(echo.a[0]), block(echo.b[0])];
      if (taken(echo, i, j)) return false;
      const place = `${i} ${j}`;
      kept.set(place, [...(kept.get(place) ?? []), echo]);
      return true;
    });
}

/** `Gen.2.2`, or `Gen.2.2-Gen.2.3`. */
const labels = (all: readonly Verse[], [from, to]: readonly [number, number]) =>
  labelText(verseRange(all[from].first, all[to].last, all[from].first));

type Shared = readonly [string, string, string];

/** The echoes of one verse: those whose place on this side begins there. */
interface Heard extends Element {
  id: string;
  /** This side, to the end of the longest echo. */
  n: Reference['n'];
  /** The other place, the score, and the verses here and there with their shared words. */
  to: [string, number, Shared[]][];
}

function heardIn(text: Text, inputs: ReadonlyMap<string, Uint8Array>): Heard[] {
  const all = readVerses(text, inputs);
  const index = new Words(all, text);
  const matches = all.map((_, at) => matchesOf(at, all, index));
  const found = all.flatMap(({book}, at) => {
    const piece = all
      .slice(at, at + PIECE)
      .flatMap((verse, i) => (verse.book === book ? [at + i] : []));
    return echoesOf(piece, matches, all, index).map(ordered);
  });
  if (!found.length)
    throw new OpError('spec', 'Inputs give no echoes', [
      {at: text.name, detail: 'verses'},
    ]);
  const byVerse = new Map<number, {end: number; to: Heard['to']}>();
  const hear = (
    here: readonly [number, number],
    there: readonly [number, number],
    score: number,
    pairs: Echo['pairs'],
  ) => {
    const verse = byVerse.get(here[0]) ?? {end: here[1], to: []};
    verse.end = Math.max(verse.end, here[1]);
    verse.to.push([
      labels(all, there),
      Math.round(score),
      pairs.map(([x, y, words]) => [
        all[x].first,
        all[y].first,
        words.map(word => all[x].words.get(word)!).join(' '),
      ]),
    ]);
    byVerse.set(here[0], verse);
  };
  for (const {score, a, b, pairs} of strongest(found)) {
    hear(a, b, score, pairs);
    hear(
      b,
      a,
      score,
      pairs
        .map(([x, y, words]): Echo['pairs'][number] => [y, x, words])
        .sort((x, y) => x[0] - y[0] || x[1] - y[1]),
    );
  }
  return [...byVerse]
    .sort(([a], [b]) => a - b)
    .map(([verse, {end, to}]) => {
      const {first} = all[verse];
      return {
        object: first.split('.').slice(0, 2).join('.'),
        at: first,
        id: `note:echoes/${first}`,
        n: verseRange(first, all[end].last, first),
        to,
      };
    });
}

const read = (inputs: ReadonlyMap<string, Uint8Array>) =>
  TEXTS.flatMap(text => heardIn(text, inputs));

const key = (row: Element) => articleKey('echoes', row.object);

/** The stored fields, in the order storage gives them. */
const fields = ({id, n, to}: Heard) =>
  [
    ['id', id],
    ['p', [{s: labelText(n), n}]],
    ['by', 'CSS'],
    ['to', to],
  ] as const;

export const adapter: Adapter = {
  read,
  map: elements =>
    [...groupObjects(elements as Heard[], key)].map(
      ([object, rows]): Mapped => ({
        key: object,
        records: rows.map(row => ({
          form: 'article',
          record: Object.fromEntries(fields(row)),
        })),
      }),
    ),
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Heard[], key),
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
