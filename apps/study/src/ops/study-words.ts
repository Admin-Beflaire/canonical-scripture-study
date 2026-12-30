/**
 * The words of a study step (Study MCP §2.13): which words of a verse are
 * content words, their lexicon articles as reading text, and where a word is
 * used.
 */
import {
  BOOKS,
  articleKey,
  compareLabels,
  comparePart,
  correctedWord,
  lemmaForms,
  norm,
  type ChapterPositions,
  type Position,
} from '@css/contracts/src/data/index.ts';
import {invalid, type Call} from '../context.ts';
import {idFilter, lookups, type Row} from '../db.ts';
import {Arr, Obj, SKIP, json, type Item, type Key} from '../envelope.ts';
import {Reader, type Range} from '../evidence.ts';
import {aidKeys, selectRows} from './aid-keys.ts';
import {list, putSource, sourceOf, type Source} from './common.ts';
import {searchKey} from './occurrences.ts';

type Fields = Record<string, unknown>;

interface Reading {
  t?: string;
  l?: string[];
  m?: string;
  lem?: string;
}
interface Word extends Reading {
  v?: Reading[];
  a?: Reading[];
}

/** A stored verse with the source it is from. */
export interface Verse {
  src: string;
  record: Fields;
}

const HEBREW = /^[HA]/;
const GREEK_NAME = /-(?:P|L|G|PG|LG)$/;

/** Whether a morphology code names a content word (Study MCP §2.13). */
export function isContent(src: string, code: string): boolean {
  const value = code.slice(code.indexOf(':') + 1);
  if (src === 'tahot')
    return value
      .replace(HEBREW, '')
      .split(/[/\\]/)
      .some(part => /^[NAVD]/.test(part) && !part.startsWith('Np'));
  if (src === 'tagnt')
    return value
      .split('+')
      .some(
        part => /^(?:[NAV]-|ADV|PREP)/.test(part) && !GREEK_NAME.test(part),
      );
  return /^(?:[NAV]-|[DP]$)/.test(value);
}

/** Prefixes, suffixes and punctuation of a written Hebrew word. */
const isPart = (id: string) => /^strong:H9\d{3}$/.test(id);

/** Every reading of a verse's words, variants and alternative analyses included. */
export const readings = (record: Fields): Reading[] =>
  ((record.w ?? []) as Word[]).flatMap((word, i) => [
    correctedWord(record, i, word) as Reading,
    ...(word.v ?? []),
    ...(word.a ?? []),
  ]);

/** The aid keys of the content words of the verses, in text order: identifiers or, without one, the lemma. */
export function contentKeys(verses: readonly Verse[]): string[] {
  const keys = new Set<string>();
  for (const {src, record} of verses)
    for (const reading of readings(record)) {
      if (typeof reading.m !== 'string' || !isContent(src, reading.m)) continue;
      const ids = (reading.l ?? []).filter(id => !isPart(id));
      for (const id of ids) keys.add(id);
      if (!ids.length)
        for (const form of lemmaForms(reading.lem ?? ''))
          keys.add(`lemma:${form}`);
    }
  return [...keys];
}

/** A word that returns: its key without a sense letter, its lemma, and its verse at each occurrence. */
export interface Repeated {
  src: string;
  k: string;
  lem?: string;
  at: string[];
}

/** The content words found more than once in the verses, by their first occurrence. */
export function repeated(verses: readonly Verse[]): Repeated[] {
  const found = new Map<string, Repeated>();
  for (const {src, record} of verses)
    for (const [i, word] of ((record.w ?? []) as Word[]).entries()) {
      const {m, l, lem} = correctedWord(record, i, word) as Reading;
      if (typeof m !== 'string' || !isContent(src, m)) continue;
      const ids = (l ?? []).filter(id => !isPart(id));
      const keys = ids.length
        ? ids.map(id => id.replace(/[A-Za-z]$/, ''))
        : lemmaForms(lem ?? '').map(form => `lemma:${form}`);
      for (const k of new Set(keys)) {
        const name = `${src} ${k}`;
        if (!found.has(name)) found.set(name, {src, k, lem, at: []});
        found.get(name)!.at.push(String(record.r));
      }
    }
  return [...found.values()].filter(({at}) => at.length > 1);
}

export const isGreek = (word: string) =>
  word.startsWith('strong:')
    ? word.startsWith('strong:G')
    : /\p{Script=Greek}/u.test(word);

const WORD =
  'a word is an identifier such as strong:G4663, or lemma:<word> in Hebrew or Greek';

/** Refuse a word that is neither a Strong identifier nor a lemma. */
export function checkWord(word: string) {
  if (
    !/^strong:[HG]\d{4,5}[A-Za-z]?$/.test(word) &&
    !(word.startsWith('lemma:') && norm(word.slice(6)))
  )
    throw invalid(`words: ${JSON.stringify(word)}: ${WORD}`);
}

/** An article body as reading text: lines and sense numbers kept, element tags removed. */
export function readingText(body: string): string {
  return body
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<sense n="([^"]*)">/g, '\n$1. ')
    .replace(/<sense>/g, '\n')
    .replace(/<\/?[A-Za-z][^<>]*>/g, '')
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** The books as the brief lexicon's references name them: by STEP's codes, their identifiers and a few older names. */
const CITED_BOOKS = (() => {
  const codes: Record<string, string> = Object.fromEntries(
    'Judg Jdg 1Kgs 1Ki 2Kgs 2Ki Ps Psa Song Sng Ezek Ezk Joel Jol Nah Nam Mark Mrk John Jhn Phil Php Phlm Phm 1John 1Jn 2John 2Jn 3John 3Jn'
      .split(' ')
      .flatMap((osis, i, all) => (i % 2 ? [] : [[osis, all[i + 1]]])),
  );
  const books = new Map(
    BOOKS.flatMap((osis): [string, string][] => [
      [codes[osis] ?? osis.slice(0, 3), osis],
      [osis.replace('Macc', 'Mac'), osis],
      [osis, osis],
    ]),
  );
  return books.set('3Ki', '1Kgs').set('4Ki', '2Kgs').set('1Jo', '1John');
})();

/** One place or range of a brief lexicon's reference, after its book: `9.42`, `48`, `42-48`, `20-2:1`. */
const CITED = /^(?:(\d+)[.:])?(\d+)(?:-(?:(\d+)[.:])?(\d+))?/;

/**
 * Whether a line of a brief lexicon cites one of the verses. A verse without a
 * chapter is in the chapter before it, or in a book of one chapter.
 */
function cites(line: string, verses: ReadonlySet<string>): boolean {
  if (!verses.size) return false;
  const wanted = [...verses].map(label => {
    const [book, chapter, verse] = label.split('.');
    return {book, at: Number(chapter) * 1000 + Number(verse)};
  });
  for (const [, reference] of line.matchAll(/<ref='([^']*)'/g)) {
    const dot = reference.indexOf('.');
    const book = CITED_BOOKS.get(reference.slice(0, dot));
    const own = wanted.filter(w => w.book === book);
    if (!own.length) continue;
    let chapter = 1;
    for (const place of reference.slice(dot + 1).split(/[;,]/)) {
      const [, c, from, endChapter, to] = place.trim().match(CITED) ?? [];
      if (!from) continue;
      chapter = Number(c ?? chapter);
      const first = chapter * 1000 + Number(from);
      const last = to
        ? Number(endChapter ?? chapter) * 1000 + Number(to)
        : first;
      if (own.some(({at}) => first <= at && at <= last)) return true;
    }
  }
  return false;
}

/** A brief lexicon's senses in full wording, `…` in place of the references of a sense that cites none of the verses. */
export function outline(body: string, verses: ReadonlySet<string>): string {
  return body
    .split(/<br\s*\/?>/i)
    .map(line =>
      cites(line, verses)
        ? line
        : line.replace(/(?:<ref='[^']*'>.*?<\/ref>[\s,;]*)+/g, '… '),
    )
    .join('\n');
}

export type Shape = (record: Fields, source: Source) => Fields;

/** The Hebrew dictionary whose articles are lists of meanings with their verses. */
export const MEANINGS = 'ubs-hebrew';

interface Meaning extends Fields {
  d?: string;
  g?: string[];
  r?: string[];
}
interface WordForm extends Fields {
  sn?: Meaning[];
}
export const formsOf = (article: Fields) => (article.forms ?? []) as WordForm[];

/** The verses that runs such as `Gen.1.1,3;2.4` stand for. */
export function runVerses(runs: readonly string[]): string[] {
  return runs.flatMap(run => {
    const dot = run.indexOf('.');
    let chapter = '';
    return run
      .slice(dot + 1)
      .split(/[;,]/)
      .map(place => {
        const at = place.indexOf('.');
        if (at >= 0) chapter = place.slice(0, at);
        return `${run.slice(0, dot)}.${chapter}.${place.slice(at + 1)}`;
      });
  });
}

/**
 * The forms of a word in outline: every meaning by its short translations and
 * the number of its verses, those that name a verse of the passage with these
 * and the description. An article that names none has every description.
 */
function outlineForms(article: Fields, native: ReadonlySet<string>): Fields[] {
  const forms = formsOf(article).map(({pos, sn = []}) => ({
    pos,
    sn: sn.map(({g, d, f, r = []}) => {
      const verses = runVerses(r);
      return {
        g,
        d,
        f,
        n: verses.length,
        here: verses.filter(verse => native.has(verse)),
      };
    }),
  }));
  const named = forms.some(({sn}) => sn.some(({here}) => here.length));
  return forms.map(({pos, sn}) => ({
    pos,
    sn: sn.map(({g, d, f, n, here}) =>
      here.length ? {g, d, f, n, here} : named && g ? {g, n} : {g, d, f, n},
    ),
  }));
}

/**
 * An article in short: its identifier, headword, gloss, status and body as
 * reading text, or its meanings. With `verses` of the passage, references are
 * given only where they name one of them; `native` has their own numbering.
 */
export const inShort =
  (verses?: ReadonlySet<string>, native?: ReadonlySet<string>): Shape =>
  (record, source) => ({
    id: record.id,
    h: record.h,
    ...(record.gloss === undefined ? {} : {gloss: record.gloss}),
    ...(record.forms === undefined
      ? {}
      : {
          forms: native ? outlineForms(record, native) : record.forms,
        }),
    ...(record.status === undefined ? {} : {status: record.status}),
    ...(typeof record.b === 'string'
      ? {
          b: readingText(
            verses && source.id === 'tbesg'
              ? outline(record.b, verses)
              : record.b,
          ),
        }
      : {}),
  });

/** Articles with the same body once, with all their identifiers and glosses, and their headwords where these differ. */
export function merged(articles: readonly Fields[]): Fields[] {
  const byText = new Map<string, Fields[]>();
  for (const article of articles) {
    const text = JSON.stringify([article.status, article.b ?? article.id]);
    byText.set(text, [...(byText.get(text) ?? []), article]);
  }
  return [...byText.values()].map(same =>
    same.length === 1
      ? same[0]
      : {
          ...same[0],
          id: same.map(a => a.id),
          h: same.every(a => a.h === same[0].h)
            ? same[0].h
            : same.map(a => a.h),
          ...(same.some(a => a.gloss) ? {gloss: same.map(a => a.gloss)} : {}),
        },
  );
}

/** The index rows of the keys in the sources, every page, and the keys without an article. */
export async function articleRows(
  call: Call,
  given: readonly string[],
  sources: (key: string) => readonly string[],
) {
  const keys = aidKeys(given, key =>
    invalid(`${JSON.stringify(key)}: ${WORD}`),
  );
  if (!keys.order.length) return {rows: [], missing: [], given: keys.given};
  const ids = idFilter([...new Set(given.flatMap(sources))]);
  const order = JSON.stringify(keys.order);
  const [first] = await lookups(call, 'saids', [['L5', [ids, order, 0]]]);
  const pages = Math.max(1, ...first.map(row => Number(row.np)));
  const further = await lookups(
    call,
    'saids',
    Array.from({length: pages - 1}, (_, i) => ['L5', [ids, order, i + 1]]),
  );
  const {rows, missing} = selectRows(keys, [first, ...further].flat(), first);
  return {rows, missing, given: keys.given};
}

/** The dictionaries of a Hebrew word: the second only where the first has no article. */
const HEBREW_WORDS = [MEANINGS, 'bdb'] as const;

/**
 * The articles of words, Greek ones from `greek`. A Hebrew word that the
 * dictionary of meanings lacks, mostly a preposition or particle, has the older one's.
 */
export async function wordRows(
  call: Call,
  words: readonly string[],
  greek: readonly string[] = ['tbesg'],
) {
  const main = await articleRows(call, words, word =>
    isGreek(word) ? greek : [HEBREW_WORDS[0]],
  );
  const lacking = main.missing.filter(word => !isGreek(word));
  if (!lacking.length) return main;
  const rest = await articleRows(call, lacking, () => [HEBREW_WORDS[1]]);
  const none = new Set(rest.missing);
  const place = new Map(
    [...words].reverse().flatMap((word, i, {length}) => {
      const at: [string, number] = [word, length - i];
      return [[word.replace(/[A-Za-z]$/, ''), at[1]] as const, at];
    }),
  );
  const at = (row: Row) => place.get(String(row.k)) ?? 0;
  return {
    ...main,
    rows: [...main.rows, ...rest.rows].sort((a, b) => at(a) - at(b)),
    missing: main.missing.filter(word => isGreek(word) || none.has(word)),
  };
}

interface ArticlesOptions {
  field: string;
  shape: Shape;
}

/**
 * One item per key and source: its articles in the given shape, read from
 * their ranges. A key without an article is left to the caller.
 */
export async function* articleItems(
  call: Call,
  rows: readonly Row[],
  k: Key | undefined,
  {field, shape}: ArticlesOptions,
): AsyncGenerator<Item> {
  const reader = new Reader(call);
  const introduced = new Set<number>();
  const planned = rows.map((row, i) => {
    const source = sourceOf(row);
    const intro = !introduced.has(source.no);
    introduced.add(source.no);
    const ranges = (
      JSON.parse(String(row.v)) as [string, number, number][]
    ).map(([part, offset, length]): Range => ({
      key: articleKey(source.id, part),
      offset,
      length,
    }));
    return {row, i, source, intro, ranges};
  });
  let first = true;
  for (const {row, i, source, intro, ranges} of planned) {
    if (k && i < (k[0] as number)) continue;
    let read = true;
    yield {
      key: [i],
      load: async () => {
        const articles: Fields[] = [];
        for (const [n, range] of ranges.entries()) {
          const upcoming = [
            ...ranges.slice(n + 1),
            ...planned.slice(i + 1).flatMap(p => p.ranges),
          ];
          const line = await reader.record(
            range,
            range.offset,
            upcoming,
            first,
          );
          if (!line) {
            read = false;
            return null;
          }
          articles.push(shape(line.record, source));
        }
        return JSON.stringify({k: row.k, src: source.id, a: merged(articles)});
      },
      place: (draft, node, whole) => {
        if (whole && intro) putSource(draft, source);
        if (node !== SKIP) draft.push(list(draft, field), node);
      },
    };
    if (!read) return;
    first = false;
  }
}

/** One word in one text, with the search keys that find it. */
export interface Use {
  /** The requested words it stands for. */
  words: string[];
  key: string;
  src: string;
  search: string[];
}

const LETTERS = ['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'];

/** Where to look for a word: each identifier of its number in the own text, and with `septuagint` a Greek word there too. */
export async function usesFor(
  call: Call,
  words: readonly string[],
  septuagint: boolean,
): Promise<Use[]> {
  const own = words.flatMap(word => {
    const src = isGreek(word) ? 'tagnt' : 'tahot';
    const number = word.match(/^(strong:[HG]\d{4,5})[A-Za-z]?$/)?.[1];
    return (number ? LETTERS.map(l => number + l) : [word]).map(key => ({
      words: [word],
      key,
      src,
      search: [searchKey(key)],
    }));
  });
  const greek = septuagint ? words.filter(isGreek) : [];
  if (!greek.length) return distinctUses(own);
  const {rows} = await articleRows(call, greek, () => ['tbesg']);
  const lemmas = await headwords(call, rows);
  return distinctUses([
    ...own,
    ...greek.map(word => {
      const number = word.replace(/[A-Za-z]$/, '');
      return {
        words: [word],
        key: word.startsWith('strong:') ? number : word,
        src: 'rahlfs',
        search: [
          searchKey(word.startsWith('strong:') ? number : word),
          ...(lemmas.get(number) ?? []),
        ],
      };
    }),
  ]);
}

/** Each identifier and text once, for all requested words it stands for. */
function distinctUses(uses: Use[]) {
  const found = new Map<string, Use>();
  for (const use of uses) {
    const name = `${use.src} ${use.key}`;
    const same = found.get(name);
    if (same) same.words.push(...use.words);
    else found.set(name, use);
  }
  return [...found.values()];
}

/** The lemma search keys of the articles, under the plain number of each. */
async function headwords(call: Call, rows: readonly Row[]) {
  const found = new Map<string, string[]>();
  for await (const item of articleItems(call, rows, undefined, {
    field: 'entries',
    shape: record => ({h: record.h}),
  })) {
    const text = await item.load();
    if (text === null) break;
    const {k, a} = JSON.parse(text) as {k: string; a: {h?: string}[]};
    const number = k.replace(/^(strong:[HG]\d+)[A-Za-z]$/, '$1');
    const keys = a.flatMap(({h}) =>
      lemmaForms(h ?? '').map(form => searchKey(`lemma:${form}`)),
    );
    found.set(number, [...new Set([...(found.get(number) ?? []), ...keys])]);
  }
  return found;
}

/** A word's positions in one text. */
export interface Hit {
  use: Use;
  source: Source;
  chapters: ChapterPositions[];
}

/** The book of a chapter or a reference, its scheme left out. */
export const bookOf = (ref: string) => ref.replace(/^[^:]*:/, '').split('.')[0];

const byPosition = (a: Position, b: Position) =>
  comparePart(a[0], b[0]) || a[1] - b[1] || (a[2] ?? -1) - (b[2] ?? -1);

/** All positions of the words, each once per word and text, from every index page; a word used only outside `books` is left without chapters. */
export async function hitsOf(
  call: Call,
  uses: readonly Use[],
  books?: readonly string[],
): Promise<Hit[]> {
  const ids = idFilter([...new Set(uses.map(use => use.src))]);
  const keys = JSON.stringify([...new Set(uses.flatMap(use => use.search))]);
  const page = (pg: number): Parameters<typeof lookups>[2][number] => [
    'L7k',
    [ids, keys, pg],
  ];
  const [first] = await lookups(call, 'text', [page(0)]);
  const pages = Math.max(1, ...first.map(row => Number(row.np)));
  const further = await lookups(
    call,
    'text',
    Array.from({length: pages - 1}, (_, i) => page(i + 1)),
  );
  const rows = [first, ...further].flat();
  return uses.flatMap(use => {
    const mine = rows.filter(
      row => row.id === use.src && use.search.includes(String(row.k)),
    );
    if (!mine.length) return [];
    const chapters = new Map<string, Map<string, Position>>();
    for (const row of mine)
      for (const [chapter, positions] of JSON.parse(
        String(row.p),
      ) as ChapterPositions[]) {
        if (books && !books.includes(bookOf(chapter))) continue;
        const held = chapters.get(chapter) ?? new Map<string, Position>();
        chapters.set(chapter, held);
        for (const position of positions) held.set(position.join(), position);
      }
    return [
      {
        use,
        source: sourceOf(mine[0]),
        chapters: [...chapters]
          .sort(([a], [b]) => compareLabels(a, b))
          .map(([chapter, held]): ChapterPositions => [
            chapter,
            [...held.values()].sort(byPosition),
          ]),
      },
    ];
  });
}

/** The verses of the words' uses in the books that come in wording, as native references. */
export interface Wording {
  refs: string[];
  /** Per word with more verses in a book than come in wording, how many do. */
  cut: [word: string, reason: string][];
}

/** A verse's place in its book, by chapter and then verse. */
const placeOf = (label: string) => {
  const [, chapter, verse] = label.split('.');
  return (parseInt(chapter) || 0) * 1000 + (parseInt(verse) || 0);
};

/**
 * The verses of each word in each of the books; of a word with more than
 * `most` verses in a book those nearest a verse of the passage, `near`, or
 * from the start of a book the passage is not in. Verses are compared by
 * number, also where the text and the passage are numbered differently.
 */
export function wordingOf(
  hits: readonly Hit[],
  {
    words,
    books,
    near,
    most,
  }: {
    words: readonly string[];
    books: readonly string[];
    near: readonly string[];
    most: number;
  },
): Wording {
  const chosen = new Set<string>();
  const cut: Wording['cut'] = [];
  const places = hits.flatMap(({use, source, chapters}) =>
    chapters
      .filter(([chapter]) => books.includes(bookOf(chapter)))
      .flatMap(([chapter, positions]) =>
        positions.map(([v]) => ({
          words: use.words,
          text: `${source.id} ${bookOf(chapter)}`,
          label: `${chapter}.${v}`,
          ref: `${source.scheme}:${chapter}.${v}`,
        })),
      ),
  );
  const passage = new Map<string, number[]>();
  for (const verse of near)
    passage.set(bookOf(verse), [
      ...(passage.get(bookOf(verse)) ?? []),
      placeOf(verse),
    ]);
  const distance = (label: string) => {
    const at = placeOf(label);
    const own = passage.get(bookOf(label)) ?? [0];
    return Math.min(...own.map(place => Math.abs(place - at)));
  };
  for (const word of words)
    for (const text of new Set(places.map(place => place.text))) {
      const verses = new Map(
        places
          .filter(place => place.text === text && place.words.includes(word))
          .map(({ref, label}) => [ref, distance(label)]),
      );
      [...verses]
        .sort(([, a], [, b]) => a - b)
        .slice(0, most)
        .forEach(([ref]) => chosen.add(ref));
      if (verses.size > most)
        cut.push([
          word,
          `${most} of its ${verses.size} verses in ${text} are in wording: choose others from \`uses\``,
        ]);
    }
  return {
    refs: [...new Set(places.map(({ref}) => ref))].filter(ref =>
      chosen.has(ref),
    ),
    cut,
  };
}

/** One item per word, text and chapter. */
export const hitItems = (hits: readonly Hit[]): Item[] =>
  hits.flatMap(({use, source, chapters}, h) =>
    chapters.map((chapter, c) => ({
      key: [h, c],
      load: async () => JSON.stringify(chapter),
      place: (draft, node, intro) => {
        const first = hits.findIndex(hit => hit.source.no === source.no) === h;
        if (intro && first && c === 0) putSource(draft, source);
        if (node === SKIP) return;
        const positions = draft.container(`use:${h}`, () => {
          const hit = new Obj();
          const arr = new Arr();
          draft.put(hit, 'key', json(use.key));
          draft.put(hit, 'src', json(use.src));
          draft.put(hit, 'p', arr);
          draft.push(list(draft, 'uses'), hit);
          return arr;
        });
        draft.push(positions, node);
      },
    })),
  );
