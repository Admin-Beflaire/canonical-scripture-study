/**
 * The Old Testament in the New: the pairs of three published lists, each once,
 * with the Greek words both passages share. See spec.md in this directory.
 */
import type {Reference} from '@css/contracts/src/data/index.ts';
import type {Element} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  labelText,
  pairAdapter,
  versesOf,
  type Pair,
} from '../../src/common/pairs.ts';
import {
  letters,
  rarityIn,
  sharedWording,
  type Shared,
} from '../../src/common/wording.ts';
import {
  readTagged,
  TAGNT_HEADER,
  verses,
} from '../../src/readers/step-tagged.ts';
import {adapter as plant} from '../bible-quotations/adapter.ts';
import {readSeptuagint} from '../rahlfs/adapter.ts';
import {adapter as step} from '../step-ot-in-nt/adapter.ts';

const STEP = 'ot_in_nt_refs.json';
const PLANT = 'quotations_range.json';
const TAGNT = ['tagnt-mat-jhn.txt', 'tagnt-act-rev.txt'];

/** From this score on two verses share wording. */
const WORDING = 10;
/** What the words other than names and numbers count in it at least. */
const BESIDES = 5;
/** A shared word at least this rare is named for a pair without shared wording. */
const RARE = 3;
/** A longer Old Testament passage is meant as a whole and not searched. */
const LONG = 12;

/** The reader verse of the Hebrew numbers in the STEPBible list. */
const READER: Readonly<Record<string, string>> = {
  'heb-mt:Ps.41.10': 'Ps.41.9',
  'heb-mt:Ps.22.19': 'Ps.22.18',
  'heb-mt:Ps.9.9': 'Ps.9.8',
  'heb-mt:Eccl.5.14': 'Eccl.5.15',
  'heb-mt:Ps.49.18': 'Ps.49.17',
  'heb-mt:Isa.64.1': 'Isa.64.2',
  'heb-mt:Ps.39.13': 'Ps.39.12',
  'heb-mt:Ps.55.23': 'Ps.55.22',
  'heb-mt:Dan.4.27': 'Dan.4.30',
  'heb-mt:Ps.75.9': 'Ps.75.8',
};

/**
 * Pairs that join passages of one row that do not belong together, and what the
 * Greek of Psalm 14:3 has from Romans 3:13-18: Paul does not quote it there.
 */
const WRONG: ReadonlySet<string> = new Set([
  'Rom.10.11 Isa.8.14',
  '1Cor.10.26 Deut.10.14',
  '1Cor.10.28 Deut.10.14',
  '2Cor.6.17 Jer.31.9',
  '1Pet.2.6 Isa.8.14',
  '1Pet.2.8 Isa.28.16',
  'Rom.3.13 Ps.14.3',
  'Rom.3.14 Ps.14.3',
  'Rom.3.15 Ps.14.3',
  'Rom.3.16 Ps.14.3',
  'Rom.3.17 Ps.14.3',
  'Rom.3.18 Ps.14.3',
]);

/** Pairs with a wrong number: the quotation is found in the verse beside it. */
const MISNUMBERED: ReadonlySet<string> = new Set([
  'Acts.7.27 Exod.2.13',
  'Acts.15.18 Amos.9.12',
  'Rom.1.17 Hab.2.3',
  'Rom.9.25 Hos.1.10',
  'Rom.10.13 Joel.2.31',
  'Rom.11.8 Deut.29.3',
  '1Cor.6.17 Gen.2.24',
  'Gal.3.11 Hab.2.3',
]);

/**
 * Quotations whose Greek shares little wording with the Septuagint: from the
 * Hebrew, from another Greek text, shortened or free. By New Testament verse.
 */
const QUOTED: Readonly<Record<string, readonly string[]>> = {
  'Matt.2.6': ['Mic.5.2'],
  'Matt.2.15': ['Hos.11.1'],
  'Matt.4.6': ['Ps.91.11'],
  'Matt.4.10': ['Deut.6.13'],
  'Matt.5.21': ['Exod.20.13', 'Deut.5.17'],
  'Matt.5.27': ['Exod.20.14', 'Deut.5.18'],
  'Matt.5.31': ['Deut.24.1'],
  'Matt.5.34': ['Isa.66.1'],
  'Matt.5.43': ['Lev.19.18'],
  'Matt.8.17': ['Isa.53.4'],
  'Matt.10.36': ['Mic.7.6'],
  'Matt.11.23': ['Isa.14.15'],
  'Matt.19.4': ['Gen.1.27'],
  'Matt.19.18': [
    'Exod.20.13',
    'Exod.20.14',
    'Exod.20.15',
    'Exod.20.16',
    'Deut.5.17',
    'Deut.5.18',
    'Deut.5.19',
    'Deut.5.20',
  ],
  'Matt.21.9': ['Ps.118.25'],
  'Matt.22.24': ['Deut.25.5'],
  'Matt.22.32': ['Exod.3.6', 'Exod.3.15'],
  'Matt.27.9': ['Zech.11.12', 'Zech.11.13'],
  'Matt.27.46': ['Ps.22.1'],
  'Mark.1.2': ['Mal.3.1'],
  'Mark.4.12': ['Isa.6.10'],
  'Mark.10.6': ['Gen.1.27'],
  'Mark.10.19': ['Exod.20.13', 'Exod.20.14', 'Exod.20.15', 'Exod.20.16'],
  'Mark.11.9': ['Ps.118.25'],
  'Mark.12.19': ['Deut.25.5'],
  'Mark.12.26': ['Exod.3.6', 'Exod.3.15'],
  'Mark.15.34': ['Ps.22.1'],
  'Luke.4.8': ['Deut.6.13'],
  'Luke.7.22': ['Isa.35.6'],
  'Luke.7.27': ['Mal.3.1'],
  'Luke.10.15': ['Isa.14.15'],
  'Luke.18.20': [
    'Exod.20.13',
    'Exod.20.14',
    'Exod.20.15',
    'Exod.20.16',
    'Deut.5.17',
    'Deut.5.18',
    'Deut.5.19',
    'Deut.5.20',
  ],
  'Luke.19.46': ['Isa.56.7'],
  'Luke.20.28': ['Deut.25.5'],
  'Luke.20.37': ['Exod.3.6', 'Exod.3.15'],
  'Luke.23.30': ['Hos.10.8'],
  'John.6.31': ['Ps.78.24'],
  'John.10.34': ['Ps.82.6'],
  'John.12.13': ['Ps.118.25'],
  'John.12.40': ['Isa.6.10'],
  'John.13.18': ['Ps.41.9'],
  'John.15.25': ['Ps.35.19'],
  'John.19.36': ['Ps.34.20'],
  'John.19.37': ['Zech.12.10'],
  'Acts.2.31': ['Ps.16.10'],
  'Acts.3.13': ['Exod.3.6', 'Exod.3.15'],
  'Acts.3.22': ['Deut.18.15'],
  'Acts.3.23': ['Deut.18.19'],
  'Acts.3.25': ['Gen.22.18', 'Gen.26.4'],
  'Acts.7.7': ['Exod.3.12'],
  'Acts.7.32': ['Exod.3.15'],
  'Acts.7.37': ['Deut.18.15'],
  'Acts.13.22': ['1Sam.13.14', 'Ps.89.20'],
  'Rom.3.10': ['Ps.14.1', 'Eccl.7.20'],
  'Rom.3.11': ['Ps.14.2'],
  'Rom.3.14': ['Ps.10.7'],
  'Rom.3.15': ['Isa.59.7'],
  'Rom.4.18': ['Gen.15.5'],
  'Rom.7.7': ['Exod.20.17', 'Deut.5.21'],
  'Rom.9.9': ['Gen.18.10', 'Gen.18.14'],
  'Rom.9.13': ['Mal.1.2'],
  'Rom.10.5': ['Lev.18.5'],
  'Rom.10.6': ['Deut.9.4'],
  'Rom.10.7': ['Deut.30.13'],
  'Rom.10.15': ['Isa.52.7'],
  'Rom.11.27': ['Isa.59.21'],
  'Rom.11.35': ['Job.41.11'],
  'Rom.13.9': [
    'Exod.20.13',
    'Exod.20.14',
    'Exod.20.15',
    'Exod.20.17',
    'Deut.5.17',
    'Deut.5.18',
    'Deut.5.19',
    'Deut.5.21',
  ],
  '1Cor.2.9': ['Isa.64.4'],
  '1Cor.3.19': ['Job.5.13'],
  '1Cor.14.21': ['Isa.28.12'],
  '2Cor.6.16': ['Lev.26.12', 'Ezek.37.27'],
  '2Cor.6.18': ['2Sam.7.14'],
  'Gal.3.8': ['Gen.12.3'],
  'Gal.3.12': ['Lev.18.5'],
  'Gal.3.13': ['Deut.21.23'],
  'Phil.2.10': ['Isa.45.23'],
  'Phil.2.11': ['Isa.45.23'],
  'Heb.1.6': ['Deut.32.43'],
  'Heb.2.13': ['Isa.8.17'],
  'Heb.3.9': ['Ps.95.9'],
  'Heb.10.7': ['Ps.40.8'],
  'Heb.10.12': ['Ps.110.1'],
  'Heb.10.17': ['Jer.31.34'],
  'Heb.10.30': ['Deut.32.36'],
  'Heb.12.20': ['Exod.19.13'],
  'Heb.13.5': ['Josh.1.5'],
  'Jas.2.11': ['Exod.20.13', 'Exod.20.14', 'Deut.5.17', 'Deut.5.18'],
  '1Pet.4.8': ['Prov.10.12'],
  '1Pet.5.7': ['Ps.55.22'],
  '2Pet.2.22': ['Prov.26.11'],
  'Jude.1.9': ['Zech.3.2'],
  'Rev.1.7': ['Zech.12.10'],
  'Rev.3.7': ['Isa.22.22'],
};

type Inputs = ReadonlyMap<string, Uint8Array>;

function input(inputs: Inputs, name: string): Uint8Array {
  const bytes = inputs.get(name);
  if (!bytes) throw new OpError('input', `Missing input ${name}`);
  return bytes;
}

/** A pair as the lists have it, in reader verses. */
interface Listed {
  a: string[];
  b: string[];
  at: string;
}

const reader = (n: Reference['n']) =>
  typeof n === 'string' ? (READER[n] ?? n) : n;

/** Every pair of the lists once, without those that are wrong. */
function listed(inputs: Inputs): Listed[] {
  const read = (from: typeof step, name: string) =>
    from.read(new Map([[name, input(inputs, name)]])) as Pair[];
  const pairs = new Map<string, Listed>();
  for (const {a, b, at} of [...read(step, STEP), ...read(plant, PLANT)]) {
    const [from, to] = [a.n, reader(b.n)];
    const id = `${labelText(from)} ${labelText(to)}`;
    if (!WRONG.has(id) && !pairs.has(id))
      pairs.set(id, {a: versesOf(from), b: versesOf(to), at});
  }
  return [...pairs.values()];
}

/** A noun, verb, adjective or adverb by its grammar code. */
const CONTENT = /=(?:N|V|A|ADV)(?:-|$)/;

/** A name or a number by its grammar code: alone they join passages by chance. */
const NAME_OR_NUMBER = /-(?:P|L|G|PG|LG|T|NUI)$/;

/** A verse of the critical text: its words in dictionary form, by letters, and which are content words, names or numbers. */
interface Verse {
  forms: string[];
  words: string[];
  content: boolean[];
  named: boolean[];
}

function newTestament(inputs: Inputs) {
  const found = new Map<string, Verse>();
  for (const name of TAGNT)
    for (const [, rows] of verses(
      readTagged(name, input(inputs, name), TAGNT_HEADER),
    ))
      for (const {eng, type, cells} of rows) {
        // Words only in other editions have no `N` or `n` in their type.
        if (!/n/i.test(type)) continue;
        if (!found.has(eng))
          found.set(eng, {forms: [], words: [], content: [], named: []});
        const verse = found.get(eng)!;
        // A number tells words with the same form apart: `ἰός (2)`.
        const form = cells[3].split(/[=,(]/)[0].trim().normalize('NFC');
        verse.forms.push(form);
        verse.words.push(letters(form));
        const [grammar] = cells[2].split(/\s+[+/&]/);
        verse.content.push(CONTENT.test(grammar));
        verse.named.push(NAME_OR_NUMBER.test(grammar));
      }
  return found;
}

/** The words of the Septuagint by reader verse, each printed text of a verse apart. */
function septuagint(inputs: Inputs) {
  const found = new Map<string, string[][]>();
  const add = (label: string, words: string[]) =>
    found.set(label, [...(found.get(label) ?? []), words]);
  const all = readSeptuagint(inputs).map(({r, lines, words}) => ({
    r,
    lines,
    words: words.map(({lemma, proposed}) => letters(proposed?.lemma ?? lemma)),
  }));
  for (const {r, lines, words} of all)
    if (!lines.length) add(r, words);
    else
      for (const {r: label, nw} of lines)
        if (label) add(label, nw ? words.slice(nw[0], nw[1]) : words);
  return {found, rarity: rarityIn(all.map(({words}) => words))};
}

const NOTHING: Verse = {forms: [], words: [], content: [], named: []};

/** What two verses share, looked up once. */
class Comparison {
  readonly #new: ReturnType<typeof newTestament>;
  readonly #old: ReturnType<typeof septuagint>;
  readonly #known = new Map<string, Shared>();

  constructor(inputs: Inputs) {
    this.#new = newTestament(inputs);
    this.#old = septuagint(inputs);
  }

  shared(a: string, b: string): Shared {
    const key = `${a} ${b}`;
    if (!this.#known.has(key)) {
      const here = this.#new.get(a)?.words ?? [];
      const texts = this.#old.found.get(b) ?? [];
      this.#known.set(
        key,
        texts
          .map(words => sharedWording(here, words, this.#old.rarity))
          .reduce((x, y) => (y.score > x.score ? y : x), {score: 0, at: []}),
      );
    }
    return this.#known.get(key)!;
  }

  /** Whether the verses share wording, and not only names and numbers. */
  worded(a: string, b: string): boolean {
    const {words, named} = this.#new.get(a) ?? NOTHING;
    const {score, at} = this.shared(a, b);
    const besides = at
      .filter(i => !named[i])
      .reduce((sum, i) => sum + this.#old.rarity(words[i]), 0);
    return score >= WORDING && besides >= BESIDES;
  }

  /** The words that carry the shared wording, in dictionary form; none when they are only small words. */
  wording(a: string, b: string): string[] {
    const {forms, content} = this.#new.get(a) ?? NOTHING;
    const {at} = this.shared(a, b);
    return at.some(i => content[i]) ? [at.map(i => forms[i]).join(' ')] : [];
  }

  /** The less common words both verses have, wherever they stand, and how rare they are together. */
  rare(a: string, b: string): {score: number; words: string} {
    const {found, rarity} = this.#old;
    const {words, forms, content} = this.#new.get(a) ?? NOTHING;
    const there = new Set(found.get(b)?.flat());
    const at = words.flatMap((word, i) =>
      content[i] &&
      there.has(word) &&
      rarity(word) >= RARE &&
      words.indexOf(word) === i
        ? [i]
        : [],
    );
    return {
      score: at.reduce((sum, i) => sum + rarity(words[i]), 0),
      words: at.map(i => forms[i]).join(' '),
    };
  }
}

type VersePair = readonly [string, string];

const cross = (a: readonly string[], b: readonly string[]): VersePair[] =>
  a
    .flatMap(x => b.map(y => [x, y] as const))
    .filter(pair => !WRONG.has(pair.join(' ')));
const isQuoted = (a: string, b: string) => QUOTED[a]?.includes(b) ?? false;

/**
 * The verse pairs of a listed pair that quote. Where none shares wording, the
 * list may have a wrong or incomplete number: then also those one verse further
 * on either side. `beside` says that only such were found.
 */
function quoting(
  {a, b}: Listed,
  texts: Comparison,
): {found: VersePair[]; beside: boolean} {
  if (b.length > LONG) return {found: [], beside: false};
  const own = cross(a, b).filter(pair => texts.worded(...pair));
  const known = cross(a, b).filter(pair => isQuoted(...pair));
  if (own.length) return {found: [...own, ...known], beside: false};
  const around = (verses: string[]) => versesOf([verses[0], verses.at(-1)!], 1);
  const near = cross(around(a), around(b)).filter(
    ([x, y]) => (a.includes(x) || b.includes(y)) && texts.worded(x, y),
  );
  return {found: [...known, ...near], beside: !known.length && near.length > 0};
}

const isNear = (x: string, y: string, by = 1) => versesOf(x, by).includes(y);

/**
 * Without the pairs whose verses both have a better match: this verse
 * elsewhere, and the quoted verse with a neighbour of this one. What a list
 * names verse for verse stays.
 */
function bestOnly(
  pairs: readonly VersePair[],
  named: ReadonlySet<string>,
  texts: Comparison,
): VersePair[] {
  const score = ([a, b]: VersePair) => texts.shared(a, b).score;
  return pairs.filter(pair => {
    const [a, b] = pair;
    const better = pairs.filter(other => score(other) > score(pair));
    return (
      isQuoted(a, b) ||
      named.has(`${a} ${b}`) ||
      !better.some(([x]) => x === a) ||
      !better.some(([x, y]) => y === b && isNear(a, x, 3))
    );
  });
}

/** Verse pairs that follow each other on both sides, as one quotation. */
function joined(pairs: readonly VersePair[]): VersePair[][] {
  const groups: VersePair[][] = [];
  for (const pair of pairs) {
    const touching = groups.filter(group =>
      group.some(([a, b]) => isNear(a, pair[0]) && isNear(b, pair[1])),
    );
    for (const group of touching) groups.splice(groups.indexOf(group), 1);
    groups.push([...touching.flat(), pair]);
  }
  return groups;
}

const span = (verses: readonly string[]): string[] => {
  const book = versesOf(verses[0], Infinity);
  const at = verses.map(verse => book.indexOf(verse));
  return book.slice(Math.min(...at), Math.max(...at) + 1);
};
const label = (verses: readonly string[]): Reference['n'] =>
  verses.length > 1 ? [verses[0], verses.at(-1)!] : verses[0];

function pair(t: string, {a, b, at}: Listed, ev: string[][]): Pair & Element {
  const [from, to] = [label(a), label(b)];
  const [here, there] = [labelText(from), labelText(to)];
  return {
    object: here.split('.')[0],
    at,
    id: `${here}~${there}`,
    a: {s: here, n: from},
    b: {s: there, n: to},
    t,
    ...(ev.length && {ev}),
    by: 'CSS',
  };
}

const within = (part: readonly string[], whole: readonly string[]) =>
  part.every(verse => whole.includes(verse));
const meet = (x: readonly string[], y: readonly string[]) =>
  x.some(verse => y.includes(verse));

function read(inputs: Inputs): Pair[] {
  const texts = new Comparison(inputs);
  const quoted = new Map<string, VersePair>();
  const places = new Map<string, string>();
  const left: Listed[] = [];
  const besides = new Set<Listed>();
  const all = listed(inputs);
  const named = new Set(
    all.flatMap(({a, b}) =>
      a.length === 1 && b.length === 1 ? [`${a[0]} ${b[0]}`] : [],
    ),
  );
  for (const item of all) {
    const {found, beside} = quoting(item, texts);
    for (const one of found) {
      quoted.set(one.join(' '), one);
      if (!places.has(one.join(' '))) places.set(one.join(' '), item.at);
    }
    // What was found beside a pair does not replace it, unless its number is wrong.
    const id = `${labelText(label(item.a))} ${labelText(label(item.b))}`;
    if (beside && !MISNUMBERED.has(id)) besides.add(item);
    if (!found.length || besides.has(item)) left.push(item);
  }
  const order = (pairs: VersePair[]) => {
    const [a, b] = [0, 1].map(side => span(pairs.map(one => one[side])));
    return pairs.sort(
      (x, y) =>
        a.indexOf(x[0]) - a.indexOf(y[0]) || b.indexOf(x[1]) - b.indexOf(y[1]),
    );
  };
  const quotations = joined(bestOnly([...quoted.values()], named, texts)).map(
    pairs => ({
      a: span(pairs.map(([a]) => a)),
      b: span(pairs.map(([, b]) => b)),
      at: places.get(pairs[0].join(' '))!,
      pairs: order(pairs),
    }),
  );
  // A list names a passage that another, or a quotation found, has more exactly.
  const leads = left.filter(
    lead =>
      lead.b.length > LONG ||
      ((besides.has(lead)
        ? !quotations.some(({a, b}) => within(lead.a, a) && within(lead.b, b))
        : !quotations.some(({a, b}) => meet(a, lead.a) && meet(b, lead.b))) &&
        !left.some(
          other =>
            other !== lead &&
            within(other.a, lead.a) &&
            within(other.b, lead.b),
        )),
  );
  return [
    ...quotations.map(({pairs, ...item}) =>
      pair(
        'quotation',
        item,
        pairs.map(([a, b]) => [a, b, ...texts.wording(a, b)]),
      ),
    ),
    ...leads.map(lead => {
      if (lead.b.length > LONG) return pair('lead', lead, []);
      // Every lead has a verse pair: a wrong pair is no listed pair.
      const [best] = cross(lead.a, lead.b)
        .map(([a, b]) => ({a, b, ...texts.rare(a, b)}))
        .sort((x, y) => y.score - x.score);
      return pair(
        'lead',
        lead,
        best.words ? [[best.a, best.b, best.words]] : [],
      );
    }),
  ];
}

export const adapter = pairAdapter('quotations', read);
