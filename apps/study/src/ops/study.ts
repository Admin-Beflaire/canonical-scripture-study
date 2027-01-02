/**
 * `study` (Study MCP §2.13): the evidence of one step, put together from the
 * windows of the other evidence operations, one group after another.
 */
import {isBook} from '@css/contracts/src/data/index.ts';
import {invalid, type Call} from '../context.ts';
import {
  Draft,
  Leaf,
  Obj,
  Scope,
  SKIP,
  json,
  serialize,
  type Item,
  type Key,
  type Window,
} from '../envelope.ts';
import type {Row} from '../db.ts';
import {Reader} from '../evidence.ts';
import {INTERPRETS, STEPS, hasStep, type Kind, type Step} from '../guidance.ts';
import {
  READER_ORDER,
  inReaderOrder,
  parseRef,
  readerVerses,
  runs,
  type Ref,
} from '../refs.ts';
import {
  checkKey,
  list,
  plain,
  putRules,
  putSource,
  sourceOf,
  type Source,
} from './common.ts';
import {linksOf, type LinkSet} from './links.ts';
import {passage, verseKeys, type PassageArgs} from './passage.ts';
import {
  articleItems,
  articleRows,
  bookOf,
  checkWord,
  contentKeys,
  hitItems,
  hitsOf,
  HEBREW_WORDS,
  MEANINGS,
  formsOf,
  inShort,
  isGreek,
  readings,
  repeated,
  usesFor,
  wordRows,
  wordingOf,
  type Hit,
  type Shape,
  type Verse,
  type Wording,
} from './study-words.ts';

export interface StudyArgs {
  kind: Kind;
  step: Step;
  refs?: string[];
  words?: string[];
  books?: string[];
}

type Fields = Record<string, unknown>;
type Json = ReturnType<typeof JSON.parse>;

/** One group of a step's evidence, under its root field. */
interface Group {
  field: string;
  /** Finding nothing here means that the request itself found nothing. */
  primary?: boolean;
  /** Whether the request found something that is not among the items. */
  elsewhere?: () => boolean;
  /** The group's own fields stand in an object under `field`; otherwise it writes `field` itself. */
  nested?: boolean;
  open(w: unknown, k: Key | undefined): Promise<Window>;
}

/** The step's passage, by testament. */
interface Passage {
  /** Every reference, overlapping verses once. */
  all: string[];
  /** Its verses: reader labels, and `<scheme>:<label>` for a verse without a reader verse. */
  verses: Set<string>;
  hebrew: string[];
  greek: string[];
}

const NT = new Set(
  'Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev'.split(
    ' ',
  ),
);
const DEUTEROCANON = new Set(
  'Tob Jdt EsthGr Wis Sir Bar EpJer PrAzar Sus Bel 1Macc 2Macc 1Esd PrMan AddPs 3Macc 2Esd 4Macc Odes PssSol'.split(
    ' ',
  ),
);
const inNT = (ref: string) => NT.has(bookOf(ref));

const rangeOf = ([from, to]: readonly [string, string]) =>
  from === to ? from : `${from}-${to.slice(to.indexOf('.') + 1)}`;

/** Whether a native verse follows another by its number, in the same chapter. */
const follows = (label: string, previous: string) => {
  const at = label.lastIndexOf('.') + 1;
  return (
    label.slice(0, at) === previous.slice(0, previous.lastIndexOf('.') + 1) &&
    /^\d+$/.test(label.slice(at)) &&
    label.slice(at) === String(Number(previous.slice(at)) + 1)
  );
};

/** Verses in their order as references, one per unbroken range within a book. */
function toRanges(verses: readonly string[]): string[] {
  const result: string[] = [];
  const isNative = (verse: string) => verse.includes(':');
  const kind = (verse: string) => isNative(verse) || bookOf(verse);
  for (let i = 0; i < verses.length;) {
    let end = i + 1;
    while (end < verses.length && kind(verses[end]) === kind(verses[i])) end++;
    const same = verses.slice(i, end);
    i = end;
    if (!isNative(same[0])) {
      result.push(...runs(same, READER_ORDER).map(rangeOf));
      continue;
    }
    const native: [string, string][] = [];
    for (const verse of same) {
      const last = native.at(-1);
      if (last && follows(verse, last[1])) last[1] = verse;
      else native.push([verse, verse]);
    }
    result.push(...native.map(rangeOf));
  }
  return result;
}

/** A record's label or range of labels as one reference. */
const refOf = (n: string | [string, string]) =>
  typeof n === 'string' ? n : rangeOf(n);

/**
 * The verses of a reference in its order: reader verses, a native reference's
 * through its map, and `<scheme>:<label>` for a native verse without one; none
 * when its scheme has no map.
 */
async function versesOf(reader: Reader, ref: Ref): Promise<string[]> {
  if (!ref.scheme) return readerVerses(ref);
  const section = await reader.section(ref.scheme, ref.book);
  return [
    ...new Set(
      (section?.natives(ref) ?? []).flatMap(({native, lines}) => {
        const readers = lines.flatMap(({r}) => (r === null ? [] : [r]));
        return readers.length ? readers : [`${ref.scheme}:${native}`];
      }),
    ),
  ];
}

/** Resolve `refs` to the verses they name, within the step's bounds. */
async function resolve(
  call: Call,
  refs: readonly string[],
  kind: Kind,
): Promise<Passage> {
  const {MAX_STEP_VERSES, MAX_GUIDED_VERSES} = call.bounds;
  const reader = new Reader(call);
  const verses = new Set<string>();
  const all: string[] = [];
  for (const ref of refs.map(parseRef)) {
    const found = await versesOf(reader, ref);
    const fresh = found.filter(verse => !verses.has(verse));
    fresh.forEach(verse => verses.add(verse));
    all.push(...(found.length ? toRanges(fresh) : [ref.text]));
  }
  if (kind === 'guided' && verses.size > MAX_GUIDED_VERSES)
    throw invalid(
      `refs: ${verses.size} verses, at most ${MAX_GUIDED_VERSES} in one step of a guided study: take the verses the question turns on, and others in steps of their own`,
    );
  if (verses.size > MAX_STEP_VERSES)
    throw invalid(
      `refs: ${verses.size} verses, at most ${MAX_STEP_VERSES} in one study: divide the passage by its literary units and study them one after another`,
    );
  return {
    all,
    verses,
    hebrew: all.filter(ref => !inNT(ref)),
    greek: all.filter(inNT),
  };
}

/** Everything a window holds, as one object; the caller bounds what it asks for. */
async function collect(
  open: (w: unknown, k: Key | undefined) => Promise<Window>,
): Promise<Json> {
  const draft = new Draft();
  let [w, k]: [unknown, Key | undefined] = [undefined, undefined];
  for (;;) {
    const window = await open(w, k);
    window.start(draft, k === undefined);
    for await (const item of window.items) {
      const text = await item.load();
      if (text !== null) item.place(draft, new Leaf(text), true);
    }
    if (window.rest) [w, k] = [window.at ?? w, window.rest];
    else if (window.following !== undefined)
      [w, k] = [window.following, undefined];
    else return JSON.parse(serialize(draft.root));
  }
}

/** The same call without its read bounds, for evidence the step's verse bound already limits. */
const unbounded = (call: Call): Call => ({
  ...call,
  bounds: {...call.bounds, MAX_READ_BYTES: Infinity, MAX_R2_READS: Infinity},
});

const once = <T>(make: () => Promise<T>) => {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
};

/** The texts a reference should have. */
const expected = (ref: Ref) => {
  if (NT.has(ref.book)) return ['tagnt'];
  return DEUTEROCANON.has(ref.book) ? ['rahlfs'] : ['tahot', 'rahlfs'];
};
/** Verses alone: `setting` gives their literary units. */
const ALONE = {context: 'none', units: false} as const;

const textsOf = (refs: readonly string[]) => [
  ...(refs.some(ref => !inNT(ref)) ? ['tahot', 'rahlfs'] : []),
  ...(refs.some(inNT) ? ['tagnt'] : []),
];

const nothing: Window = {start() {}, items: plain([], undefined)};

/** A window of values that need no read of their own. */
const ready = (
  k: Key | undefined,
  items: Item[],
  start: Window['start'] = () => {},
): Window => ({start, items: plain(items, checkKey(k, [true]))});

/** A source as a collected result names it. */
const sourceIn = (found: Json, id: string): Source => ({
  no: 0,
  id,
  kind: found.src[id].kind,
  scheme: found.src[id].scheme,
  cite: JSON.stringify(found.src[id].cite),
});

/** Add to what the request has no evidence of: `missing` words or codes, `none` sources. */
function lacks(
  draft: Draft,
  field: 'missing' | 'none',
  values: readonly unknown[],
) {
  if (field === 'none') putRules(draft, values as string[]);
  for (const value of values) draft.push(list(draft, field), json(value));
}
/** A key without its sense letter. */
const plainKey = (key: string) => key.replace(/[A-Za-z]$/, '');
const withReason = (keys: readonly string[], reason: string) =>
  keys.map(key => [key, reason]);

/** One value under `field`, with the sources it is from. */
const valueItem = (
  i: number,
  field: string,
  value: unknown,
  sources: Source | readonly Source[],
  first: boolean,
): Item => ({
  key: [i],
  load: async () => JSON.stringify(value),
  place: (draft, node, intro) => {
    if (intro && first)
      for (const source of [sources].flat()) putSource(draft, source);
    if (node !== SKIP) draft.push(list(draft, field), node);
  },
});

/** A window without the items whose value `left` recognizes; what these introduce, such as a unit, still comes. */
const leaving = (window: Window, left: (value: Json) => boolean): Window => ({
  ...window,
  items: (async function* () {
    for await (const item of window.items) {
      let out = false;
      yield {
        key: item.key,
        load: async () => {
          const text = await item.load();
          out = text !== null && left(JSON.parse(text));
          return out ? 'null' : text;
        },
        place: (draft, node, intro) =>
          item.place(draft, out ? SKIP : node, intro),
      };
    }
  })(),
});

/** A record of a relation, with the source it is from. */
interface Relation {
  src: string;
  rec: Fields;
  /** The side in the passage, the first when both are, and the verses of each side. */
  near?: string;
  here: string[];
  there: string[];
  /** The verses of each side outside the passage, and as references the side that `near` is related to. */
  outside: string[];
  other: string[];
}

/** A relation with its sides in reader numbering, by which of them touch the passage. */
async function related(
  reader: Reader,
  {src, rec}: {src: string; rec: Fields},
  passage: ReadonlySet<string>,
): Promise<Relation> {
  const sides = await Promise.all(
    [rec.a, rec.b].map(async side => {
      const ref = parseRef(refOf((side as {n: string}).n));
      const verses = await versesOf(reader, ref);
      return {
        refs: verses.length ? toRanges(verses) : [ref.text],
        verses: verses.length ? verses : [ref.text],
        touches: verses.some(verse => passage.has(verse)),
      };
    }),
  );
  const near = sides.find(side => side.touches);
  const far = sides.find(side => side !== near)!;
  return {
    src,
    rec,
    near: near?.refs.join(', '),
    here: near?.verses ?? [],
    there: far.verses,
    outside: sides.flatMap(side => (side.touches ? [] : side.verses)),
    other: far.refs,
  };
}

/** What the groups of one call share, each read once. */
class Evidence {
  readonly passage: Passage;
  private readonly call: Call;
  constructor(call: Call, resolved: Passage) {
    this.call = call;
    this.passage = resolved;
  }

  /** The requested verses with every stored field, from the text each reference is studied in. */
  readonly verses = once(async () => {
    const refs = this.passage.all;
    const found = await collect((w, k) =>
      passage(
        unbounded(this.call),
        {...ALONE, refs, sources: textsOf(refs), detail: 'full'},
        w,
        k,
      ),
    );
    const texts = (found.passages as Json[]).flatMap(({texts: all = []}) =>
      (all as Json[]).filter(
        text =>
          text.src !== 'rahlfs' || !all.some((t: Json) => t.src === 'tahot'),
      ),
    );
    return {
      found,
      texts,
      records: texts.flatMap((text): Verse[] =>
        ((text.records ?? []) as Fields[])
          .filter(record => record.k === undefined)
          .map(record => ({src: text.src as string, record})),
      ),
    };
  });

  /** For each quotation of the Old Testament where the passage has kyrios: the quoted verses whose Hebrew has YHWH. */
  async divineName(quotes: readonly Relation[]) {
    const kyrios = new Set(
      (await this.verses()).records.flatMap(({src, record}) =>
        src === 'tagnt' && hasKyrios(record) ? [String(record.r)] : [],
      ),
    );
    const asked = quotes.filter(
      ({here, there}) =>
        here.some(verse => kyrios.has(verse)) && !there.some(inNT),
    );
    const refs = [...new Set(asked.flatMap(({other}) => other))];
    if (!refs.length) return new Map<Relation, Fields>();
    const found = await collect((w, k) =>
      passage(
        unbounded(this.call),
        {...ALONE, refs, sources: ['tahot'], detail: 'text'},
        w,
        k,
      ),
    );
    const named = new Map<string, string[]>(
      (found.passages as Json[]).map(({ref, texts = []}) => [
        ref,
        texts.flatMap(({src, records = []}: Json) =>
          records
            .filter(({w = []}: Json) => w.some(isYhwh))
            .map(({r}: Json) => `${found.src[src].scheme}:${r}`),
        ),
      ]),
    );
    return new Map(
      asked.flatMap((quote): [Relation, Fields][] => {
        const yhwh = quote.other.flatMap(ref => named.get(ref) ?? []);
        const here = quote.here.filter(verse => kyrios.has(verse));
        return yhwh.length ? [[quote, {kyrios: here, yhwh}]] : [];
      }),
    );
  }

  /** Every recorded relation of the passage in the given lists. */
  relations(sources: string[]) {
    return once(async () => {
      const found = await collect((w, k) =>
        linksOf(unbounded(this.call), {refs: this.passage.all, sources}, w, k),
      );
      const reader = new Reader(unbounded(this.call));
      const records = await Promise.all(
        (found.links as Json[])
          .filter(({rec}) => typeof rec === 'object')
          .map(link => related(reader, link, this.passage.verses)),
      );
      return {found, records, none: (found.none ?? []) as string[]};
    });
  }
}

/** Relations as references: once for each pair of places, with the lists that have it. */
function referenceItems(
  field: string,
  found: Json,
  records: readonly Relation[],
): Item[] {
  const pairs = new Map<
    string,
    {near: string; other: string[]; lists: Map<string, Relation>}
  >();
  for (const relation of records) {
    const {src, rec, near, other} = relation;
    if (!near) continue;
    const name = JSON.stringify([near, other]);
    if (!pairs.has(name)) pairs.set(name, {near, other, lists: new Map()});
    pairs.get(name)!.lists.set(`${src} ${String(rec.by)}`, relation);
  }
  const groups = new Map<
    string,
    {lists: Relation[]; p: Map<string, string[]>}
  >();
  for (const {near, other, lists} of pairs.values()) {
    const name = [...lists.keys()].sort().join();
    if (!groups.has(name))
      groups.set(name, {lists: [...lists.values()], p: new Map()});
    const {p} = groups.get(name)!;
    p.set(near, [...new Set([...(p.get(near) ?? []), ...other])]);
  }
  return [...groups.values()].map(({lists, p}, i) => {
    const sources = [...new Set(lists.map(({src}) => src))];
    const by = [...new Set(lists.map(({rec}) => rec.by))];
    return valueItem(
      i,
      field,
      {src: sources, by, p: [...p]},
      sources.map(id => sourceIn(found, id)),
      true,
    );
  });
}

/** The leads of the list as one item: this side, the other side, the less common words both have and, where a side is a range, the verses that have them. */
function leadItems(found: Json, leads: readonly Relation[]): Item[] {
  if (!leads.length) return [];
  const p = leads.map(({near, other, rec}) => {
    const [from, to, words] = (rec.ev as string[][] | undefined)?.[0] ?? [];
    const places = String(rec.id).split('~');
    const exact = places[0] === from && places[1] === to;
    return [
      near,
      other.join(', '),
      ...(words ? [words] : []),
      ...(words && !exact ? [`${from}~${to}`] : []),
    ];
  });
  const sources = [...new Set(leads.map(({src}) => src))];
  const by = [...new Set(leads.map(({rec}) => rec.by))];
  return [
    valueItem(
      0,
      'allusions',
      {src: sources, by, p},
      sources.map(id => sourceIn(found, id)),
      true,
    ),
  ];
}

/** Whether a word in wording is the divine name, with or without prefixes and points. */
const isYhwh = (word: Json) =>
  String(word.t ?? word)
    .split(/[/\\]/)
    .some(part => part.replace(/[^\u05d0-\u05ea]/g, '') === 'יהוה');

/** Whether a verse of the New Testament text has kyrios, in any reading. */
const hasKyrios = (record: Fields) =>
  readings(record).some(({l}) => l?.some(id => /^strong:G2962/.test(id)));

const without = (record: Fields, names: string[]) =>
  Object.fromEntries(
    Object.entries(record).filter(([name]) => !names.includes(name)),
  );

/** A record of the grammar sources: who is meant first, then the outline. */
const clause: LinkSet['show'] = record => {
  const {id, frame, subj, ref} = record;
  const first = {id, frame, subj, ref};
  return {...first, ...without(record, ['p', ...Object.keys(first)])};
};
/** An aligned verse: its `id` names both verses. */
const pairs: LinkSet['show'] = record => without(record, ['a', 'b']);
/**
 * What the alignment marks: more or less in the Greek, another reading, a
 * doubt, words added later, a witness or passage (`<sp>`), exchanged
 * consonants (`.rd`), a root whose `=` is missing (`@כון`).
 */
const MARKED =
  /--\+|---|=|''|\*|\?|\{later\}|<[a-z\d]|(?:^|\s)(?:\.[^\s.]|@[א-ת])/;
/** Remarks on the way of translating: `=%p+`, and `=@` that names no Hebrew word. */
const REMARK = /=[a-z?]*%\S*(?: \?)?|=\??@(?!\S*[א-ת])\S*/g;
/** A side with nothing to answer the other: `---`, `--+ ''`, with the marks that may follow. */
const NOTHING = /^(?:---|--\+)(?: ''| \{x\}| ,,a)*$/;
/** Words without marks of their own, but for Aramaic. */
const PLAIN = /^(?:[^\s=?*^~{}<>[\].,']+(?: ,,a)?(?: |$))+$/;

/** Whether two neighbouring lines continue one stretch that only one text has. */
const continues = (before: string[], next: string[]) =>
  [0, 1].some(
    side =>
      NOTHING.test(next[side]) &&
      before[side] === next[side] &&
      PLAIN.test(before[1 - side]) &&
      PLAIN.test(next[1 - side]),
  );

/** Only the pairs that differ; a stretch that one text lacks is one pair. */
function differences(pairs: string[][]): string[][] {
  const result: string[][] = [];
  let last: string[] | undefined;
  for (const pair of pairs) {
    if (!pair.some(side => MARKED.test(side.replace(REMARK, '')))) {
      last = undefined;
    } else if (last && continues(last, pair)) {
      const side = NOTHING.test(pair[0]) ? 1 : 0;
      last[side] += ` ${pair[side]}`;
    } else {
      last = [...pair];
      result.push(last);
    }
  }
  return result;
}
const differing: LinkSet['show'] = record => ({
  id: record.id,
  ev: differences((record.ev ?? []) as string[][]),
  by: record.by,
});
const title: LinkSet['show'] = ({id, h}) => ({id, h});

/** Verses without their context or units. */
const verseWindow =
  (call: Call, args: PassageArgs) => (w: unknown, k: Key | undefined) =>
    passage(call, {...ALONE, expect: expected, ...args}, w, k);

/** What is quoted, in wording, and what may be taken up. */
function quotationGroups(call: Call, ev: Evidence): Group[] {
  const relations = ev.relations(['quotations']);
  const isQuote = ({rec}: Relation) => rec.t === 'quotation';
  return [
    {
      field: 'quotes',
      open: async (_, k) => {
        const {found, records, none} = await relations();
        const quotes = records.filter(isQuote);
        const names = await ev.divineName(quotes);
        return ready(
          k,
          quotes.map((quote, i) => {
            const {src, rec} = quote;
            // Its `id` names both passages.
            const {id, ev: shared, by} = rec;
            return valueItem(
              i,
              'quotes',
              {id, ev: shared, by, ...names.get(quote)},
              [sourceIn(found, src)],
              true,
            );
          }),
          draft => lacks(draft, 'none', none),
        );
      },
    },
    {
      field: 'quoted',
      nested: true,
      open: async (w, k) => {
        const {records} = await relations();
        const outside = new Set(
          records.filter(isQuote).flatMap(record => record.outside),
        );
        const refs = [
          ...toRanges(inReaderOrder(outside)),
          ...toRanges([...outside].filter(verse => verse.includes(':'))),
        ];
        return refs.length
          ? verseWindow(call, {refs, sources: textsOf(refs), detail: 'text'})(
              w,
              k,
            )
          : nothing;
      },
    },
    {
      field: 'allusions',
      open: async (_, k) => {
        const {found, records} = await relations();
        const leads = records.filter(record => !isQuote(record));
        return ready(k, leadItems(found, leads));
      },
    },
  ];
}

/** The evidence of `text`, and for a word study with `refs` its passage. */
function textGroups(call: Call, ev: Evidence): Group[] {
  const {all, hebrew, greek} = ev.passage;
  const linked = (set: LinkSet) => (w: unknown, k: Key | undefined) =>
    linksOf(call, set, w, k);
  return [
    {
      field: 'text',
      nested: true,
      primary: true,
      open: verseWindow(call, {refs: all, sources: textsOf(all)}),
    },
    {
      field: 'clauses',
      nested: true,
      open: linked({
        refs: all,
        sources: [
          ...(hebrew.length ? ['macula-hebrew'] : []),
          ...(greek.length ? ['macula-greek'] : []),
        ],
        show: clause,
      }),
    },
    ...(hebrew.length
      ? [
          {
            field: 'differences',
            nested: true,
            open: async (w: unknown, k: Key | undefined) =>
              leaving(
                await linked({
                  refs: hebrew,
                  sources: ['catss'],
                  show: differing,
                })(w, k),
                // A record named again was given before.
                rec => typeof rec === 'string' || !rec.ev.length,
              ),
          },
        ]
      : []),
    ...quotationGroups(call, ev),
  ];
}

/** The content words that return in the passage, each with its places. */
const repeatedGroup = (ev: Evidence): Group => ({
  field: 'repeated',
  open: async (_, k) => {
    const {found, records} = await ev.verses();
    return ready(
      k,
      repeated(records).map(({src, ...word}, i) =>
        valueItem(i, 'repeated', word, sourceIn(found, src), true),
      ),
    );
  },
});

/** The verses of the passage in the wording of each base text. */
const wordingGroup = (call: Call, ev: Evidence): Group => ({
  field: 'text',
  nested: true,
  primary: true,
  open: verseWindow(call, {
    refs: ev.passage.all,
    sources: textsOf(ev.passage.all),
    detail: 'text',
  }),
});

/** What a written translation is checked against: the wording of each base text and the words that return. */
const checkGroups = (call: Call, ev: Evidence): Group[] => [
  wordingGroup(call, ev),
  repeatedGroup(ev),
];

/** The names of the morphology codes with their notes, then the articles of the content words and those that return. */
function wordGroups(call: Call, ev: Evidence): Group[] {
  return [
    {
      field: 'forms',
      open: async (_, k) => {
        const {records} = await ev.verses();
        const codes = new Set(
          records.flatMap(({record}) =>
            verseKeys(record, null, ['morph-heb', 'morph-grk']),
          ),
        );
        const {rows, missing} = await articleRows(call, [...codes], code => [
          code.startsWith('morph-heb:') ? 'tehmc' : 'tegmc',
        ]);
        const named = articleItems(call, rows, checkKey(k, [true]), {
          field: 'forms',
          shape: ({h, n}) => ({h, ...(n ? {n} : {})}),
        });
        return {
          start: draft =>
            lacks(draft, 'missing', withReason(missing, 'no name')),
          items: formItems(
            named,
            rows.map(row => String(row.k)),
          ),
        };
      },
    },
    {
      field: 'words',
      open: async (_, k) => {
        const {records} = await ev.verses();
        const {rows, missing} = await wordRows(call, contentKeys(records));
        const native = new Set(
          records
            .filter(({src}) => src === 'tahot')
            .map(({record}) => String(record.r)),
        );
        return {
          start: draft =>
            lacks(draft, 'missing', withReason(missing, 'no article')),
          items: articleItems(call, rows, checkKey(k, [true]), {
            field: 'words',
            shape: inShort(ev.passage.verses, native),
          }),
        };
      },
    },
    repeatedGroup(ev),
  ];
}

/** Morphology codes with their names, as one object. */
async function* formItems(
  named: AsyncGenerator<Item>,
  codes: readonly string[],
): AsyncGenerator<Item> {
  for await (const item of named)
    yield {
      key: item.key,
      load: async () => {
        const text = await item.load();
        if (!text) return text;
        const {h, n} = JSON.parse(text).a[0];
        return JSON.stringify(n ? {h, n} : h);
      },
      place: (draft, node, intro) => {
        item.place(draft, SKIP, intro);
        if (node === SKIP) return;
        const forms = draft.field('forms', () => new Obj());
        draft.put(forms, codes[item.key[0] as number], node);
      },
    };
}

/** One reference for each literary unit that verses stand in, those already in `units` left out, and the verses without a unit. */
function unitRefs(found: Json, texts: readonly Json[], units: Set<string>) {
  const starts: string[] = [];
  const loose: string[] = [];
  for (const {src, req} of texts)
    for (const [native, readers, unit] of (req ?? []) as Json[]) {
      const own = `${found.src[src].scheme}:${native}`;
      // Without correspondences the verse has its reader label.
      if (!unit) loose.push(readers ? (readers[0]?.[0] ?? own) : native);
      else if (!units.has(unit)) starts.push(own);
      if (unit) units.add(unit);
    }
  return [...starts, ...toRanges(loose)];
}

/** The literary units of the passage in wording; the verses of the passage itself stand in `text`. */
function sectionGroup(call: Call, ev: Evidence): Group {
  return {
    field: 'sections',
    nested: true,
    primary: true,
    open: async (w, k) => {
      const {found, texts, records} = await ev.verses();
      const given = new Set(records.map(({record}) => record.r));
      const refs = unitRefs(found, texts, new Set());
      if (!refs.length) return nothing;
      const window = await passage(
        call,
        {
          refs,
          sources: [...new Set(texts.map(text => text.src as string))],
          context: 'block',
          detail: 'text',
          expect: () => [],
        },
        w,
        k,
      );
      // Hebrew and Greek verses can share a label and differ in numbering: then all stay.
      const labels = new Set(texts.map(text => text.src));
      return labels.has('tahot') && labels.has('rahlfs')
        ? window
        : leaving(window, ({k: kind, r}) => !kind && given.has(r));
    },
  };
}

/** The older dictionary comes first: it has a name only where the other does not cover it. */
const lexiconsOf = (name: string) =>
  isGreek(name) ? ['tbesg'] : [...HEBREW_WORDS].reverse();
const LEXICONS = ['tbesg', ...HEBREW_WORDS].reverse();
const ORIGINS = 'name-origins';

/** For the names, by position, the row of its article in a source: with the first of the names that share it. */
function shared(names: readonly Row[], rows: readonly Row[]) {
  const left = new Map(rows.map(row => [plainKey(String(row.k)), row]));
  return names.map(row => {
    const key = plainKey(String(row.k));
    const article = left.get(key);
    left.delete(key);
    return article;
  });
}

/** What an article says of a name: its body, or its meanings with their descriptions. */
const saidOf = (article: Fields): string[] =>
  typeof article.b === 'string'
    ? [article.b]
    : formsOf(article).flatMap(({sn = []}) =>
        sn.map(({g = [], d = ''}) => `${g.join(', ')}: ${d}`),
      );

/**
 * The names of the passage, each with what the lexicon of its language says of
 * it, the words it is built from (`of`) and the verses that give or explain it
 * (`at`). An article is read with its item, and comes with the first of the
 * names that share it.
 */
async function nameWindow(
  call: Call,
  names: readonly Row[],
  wording: ReadonlyMap<string, ReadonlySet<string>>,
  shape: Shape,
  k: Key | undefined,
): Promise<Window> {
  const {rows} = await articleRows(
    call,
    names.map(row => String(row.k)),
    name => [...lexiconsOf(name), ORIGINS],
  );
  const from = (checkKey(k, [true])?.[0] as number) ?? 0;
  const inSource = (source: string) =>
    shared(
      names,
      rows.filter(({id}) => id === source),
    );
  const said = LEXICONS.map(inSource);
  const origins = inSource(ORIGINS);
  const articles = (of: readonly (Row | undefined)[], shape: Shape) =>
    articleItems(
      call,
      of.slice(from).flatMap(row => (row ? [row] : [])),
      undefined,
      {field: 'names', shape},
    );
  const read = async (item: Item | undefined): Promise<Json[] | null> => {
    if (!item) return [];
    const text = await item.load();
    return text === null ? null : (JSON.parse(text) as Json).a;
  };
  async function* items(): AsyncGenerator<Item> {
    const lexicons = said.map(found => articles(found, shape));
    const built = articles(origins, ({of, doubt, at}) => ({of, doubt, at}));
    for (const [i, row] of names.entries()) {
      if (i < from) continue;
      const entries: Item[] = [];
      for (const [n, found] of said.entries()) {
        const entry = found[i] && (await lexicons[n].next());
        if (entry?.done) return;
        if (entry) entries.push(entry.value);
      }
      const origin = origins[i] && (await built.next());
      if (origin?.done) return;
      const name = String(row.k);
      const sources = [row, ...said.map(found => found[i]), origins[i]].flatMap(
        found => (found ? [sourceOf(found)] : []),
      );
      const value = {k: name, t: [...(wording.get(name) ?? [])]};
      yield {
        ...valueItem(i, 'names', value, sources, true),
        load: async () => {
          const texts: Fields[] = [];
          for (const entry of entries) {
            const found = await read(entry);
            if (!found) return null;
            texts.push(...found);
          }
          const parts = await read(origin?.value);
          if (!parts) return null;
          const b = texts.flatMap(saidOf).join('\n\n');
          return JSON.stringify({...value, ...(b && {b}), ...parts[0]});
        },
      };
    }
  }
  return {
    start: draft => lacks(draft, 'none', names.length ? [] : ['tipnr']),
    items: items(),
  };
}

function settingGroups(call: Call, ev: Evidence): Group[] {
  return [
    sectionGroup(call, ev),
    {
      field: 'names',
      open: async (_, k) => {
        const {records} = await ev.verses();
        const wording = new Map<string, Set<string>>();
        for (const {record} of records)
          for (const {t, l} of readings(record))
            for (const id of t ? (l ?? []) : [])
              for (const key of [id, id.replace(/[A-Za-z]$/, '')])
                wording.set(key, (wording.get(key) ?? new Set()).add(t!));
        const ids = records.flatMap(({record}) =>
          verseKeys(record, null, ['strong']),
        );
        const {rows} = await articleRows(call, [...new Set(ids)], () => [
          'tipnr',
        ]);
        return nameWindow(call, rows, wording, inShort(ev.passage.verses), k);
      },
    },
    {
      field: 'things',
      nested: true,
      open: (w, k) =>
        linksOf(
          call,
          {refs: ev.passage.all, sources: ['ubs-realia'], show: title},
          w,
          k,
        ),
    },
  ];
}

/** The articles of the requested words, whole. */
function entriesGroup(
  call: Call,
  words: readonly string[],
  greek: readonly string[],
): Group {
  return {
    field: 'entries',
    primary: true,
    open: async (_, k) => {
      const {rows, missing} = await wordRows(call, words, greek);
      return {
        start: draft =>
          lacks(draft, 'missing', withReason(missing, 'no article')),
        items: articleItems(call, rows, checkKey(k, [true]), {
          field: 'entries',
          shape: inShort(),
        }),
      };
    },
  };
}

const raw: Shape = record => record;

/** Articles read whole at once, by key. */
async function articles(
  call: Call,
  keys: readonly string[],
  sources: string[],
) {
  const {rows} = await articleRows(call, keys, () => sources);
  const result: Fields[] = [];
  const items = articleItems(unbounded(call), rows, undefined, {
    field: 'entries',
    shape: raw,
  });
  for await (const item of items)
    result.push(...(JSON.parse((await item.load())!) as Json).a);
  return {rows, result};
}

const relatives = (found: readonly Fields[]) => [
  ...new Set(
    found.flatMap(article =>
      formsOf(article).flatMap(({rel}) =>
        ((rel ?? []) as string[]).map(word => `lemma:${word}`),
      ),
    ),
  ),
];

const lemmasOf = (article: Fields) =>
  (article.k as string[]).filter(key => key.startsWith('lemma:'));

/** The Hebrew words the dictionary relates to the requested ones, directly or by the word they come from. */
function familyGroup(call: Call, words: readonly string[]): Group {
  return {
    field: 'family',
    open: async (_, k) => {
      const hebrew = words.filter(word => !isGreek(word));
      if (!hebrew.length) return nothing;
      const own = await articles(call, hebrew, [MEANINGS]);
      if (!own.rows.length) return nothing;
      const ids = new Set(own.result.map(article => String(article.id)));
      const heads = new Set(own.result.flatMap(lemmasOf));
      const seen = new Map<string, Fields>();
      const read = async (related: string[]) => {
        const fresh = related.filter(
          word =>
            !heads.has(word) &&
            ![...seen.values()].some(a => lemmasOf(a).includes(word)),
        );
        if (!fresh.length) return [];
        const {result} = await articles(call, fresh, [MEANINGS]);
        // A key leaves out the vowels: only the word itself is meant.
        const meant = result.filter(
          article =>
            lemmasOf(article).some(word => fresh.includes(word)) &&
            !ids.has(String(article.id)),
        );
        for (const article of meant) seen.set(String(article.id), article);
        return meant;
      };
      const near = await read(relatives(own.result));
      const sources = near.filter(article =>
        relatives([article]).some(word => heads.has(word)),
      );
      await read(relatives(sources));
      const [row] = own.rows;
      const source: Source = {
        no: 0,
        id: String(row.id),
        kind: String(row.kind),
        scheme: String(row.scheme),
        cite: String(row.cite),
      };
      return ready(
        k,
        [...seen.values()].map((article, i) =>
          valueItem(
            i,
            'family',
            {
              id: article.id,
              k: article.k,
              h: article.h,
              g: [
                ...new Set(
                  formsOf(article).flatMap(({sn = []}) =>
                    sn.flatMap(({g}) => g ?? []),
                  ),
                ),
              ],
            },
            source,
            i === 0,
          ),
        ),
      );
    },
  };
}

/** Where the words are used, by chapter; `cut` names those whose wording is not whole. */
function usesGroup(
  words: readonly string[],
  all: () => Promise<Hit[]>,
  cut: () => Promise<Wording['cut']>,
): Group {
  let elsewhere = false;
  return {
    field: 'uses',
    primary: true,
    elsewhere: () => elsewhere,
    open: async (_, k) => {
      const hits = await all();
      const here = hits.filter(hit => hit.chapters.length);
      elsewhere = hits.length > 0;
      const has = (found: readonly Hit[], word: string) =>
        found.some(({use}) => use.words.includes(word));
      const missing = words
        .filter(word => !has(here, word))
        .map(word => [
          word,
          has(hits, word) ? 'no use in these books' : 'no use found',
        ])
        .concat(await cut());
      return {
        start: draft => lacks(draft, 'missing', missing),
        items: plain(hitItems(here), checkKey(k, [true, true])),
      };
    },
  };
}

/** Where the words are used, then the verses of the chosen books in wording; `near` are the verses of the passage. */
function usesGroups(
  call: Call,
  args: StudyArgs,
  books: string[],
  near: string[],
): Group[] {
  const words = args.words!;
  const wordStudy = args.kind === 'word';
  // The Greek of every book outside the New Testament is the Septuagint.
  const septuagint =
    wordStudy || [...books, ...near.map(bookOf)].some(book => !NT.has(book));
  const all = once(async () =>
    hitsOf(call, await usesFor(call, words, septuagint), args.books),
  );
  // A word study is about the word itself: there every verse comes.
  const most = wordStudy ? Infinity : call.bounds.MAX_WORD_VERSES;
  const wording = async (of: (hit: Hit) => boolean) =>
    wordingOf((await all()).filter(of), {words, books, near, most});
  const whole = once(() => wording(() => true));
  return [
    usesGroup(words, all, async () => (await whole()).cut),
    {
      field: 'wording',
      nested: true,
      open: async (w, k) => {
        const {refs} = await whole();
        const sources = ['tahot', 'tagnt', 'rahlfs'];
        return refs.length
          ? passage(
              call,
              {
                refs,
                sources,
                ...ALONE,
                detail: 'text',
                expect: () => [],
              },
              w,
              k,
            )
          : nothing;
      },
    },
    ...(wordStudy && !words.every(isGreek)
      ? [
          {
            field: 'aligned',
            nested: true,
            open: async (w: unknown, k: Key | undefined) => {
              const {refs} = await wording(({use}) => use.src === 'tahot');
              return refs.length
                ? linksOf(call, {refs, sources: ['catss'], show: pairs}, w, k)
                : nothing;
            },
          },
        ]
      : []),
  ];
}

function meaningGroups(
  call: Call,
  args: StudyArgs,
  ev: Evidence | undefined,
): Group[] {
  const {kind, words} = args;
  if (!words) return [];
  // The references too: one without a verse still names its book.
  const near = ev ? [...ev.passage.all, ...ev.passage.verses] : [];
  const books = args.books ?? [...new Set(near.map(bookOf))];
  const uses = usesGroups(call, args, books, near);
  if (kind === 'word') return uses;
  return [entriesGroup(call, words, ['tbesg', 'tflsj']), ...uses];
}

/** Verses of the passage that are ranked together, and the echoes kept for them. */
const TOGETHER = 4;
const [FEWEST, MOST, ALL] = [4, 8, 72];

/** An echo: its other place, its score, and the verses here and there with the words they share and their part of the score, `parallel` where both places tell the same. */
type Echo = [string, number, [string, string, string, number, 'parallel'?][]];

/** The echoes with one chapter, and whether a passage there tells the same. */
interface Heard {
  to: string;
  parallel?: true;
  at: string[][];
}

/** How much the strongest pair of a chapter outweighs its number of pairs: 1 is their sum. */
const PEAK = 1.5;

/**
 * The strongest echoes of every part of the passage, by the chapter they lead
 * to, the chapter with the strongest echoes first. A passage that tells the
 * same takes no place from the others.
 */
export function echoesOf(
  records: readonly {to: Echo[]}[],
  verses: readonly string[],
): Heard[] {
  const place = new Map(verses.map((verse, i) => [verse, i]));
  const found = records
    .flatMap(({to}) => to)
    .map(([, , all]) => {
      // It counts for what it has in this passage.
      const shared = all.filter(([here]) => place.has(here));
      return {
        score: shared.reduce((sum, [, , , part]) => sum + part, 0),
        shared,
        parallel: shared.some(([, , , , parallel]) => parallel),
      };
    })
    .filter(
      ({shared}) =>
        shared.length > 0 && !shared.some(([, there]) => place.has(there)),
    )
    .sort((a, b) => b.score - a.score);
  const parts = Math.ceil(verses.length / TOGETHER);
  const most = Math.min(MOST, Math.max(FEWEST, Math.floor(ALL / parts)));
  const counts = new Map<number, number>();
  const chapters = new Map<
    string,
    {score: number; at: string[][]; parallel?: true}
  >();
  for (const {shared, parallel} of found) {
    const part = Math.floor(place.get(shared[0][0])! / TOGETHER);
    const count = counts.get(part) ?? 0;
    if (!parallel) {
      if (count === most) continue;
      counts.set(part, count + 1);
    }
    const name = shared[0][1].split('.').slice(0, 2).join('.');
    const chapter = chapters.get(name) ?? {score: 0, at: []};
    chapter.score += shared.reduce((sum, [, , , x]) => sum + x ** PEAK, 0);
    chapter.at.push(...shared.map(pair => pair.slice(0, 3) as string[]));
    if (parallel) chapter.parallel = true;
    chapters.set(name, chapter);
  }
  return [...chapters]
    .sort(([, a], [, b]) => b.score - a.score)
    .map(([to, {at, parallel}]) => ({to, ...(parallel && {parallel}), at}));
}

/** The source with the echoes of a passage: each Testament is compared with itself. */
const echoSource = (ref: string) => (inNT(ref) ? 'echoes-nt' : 'echoes');

/** The chapters whose passages come in wording beside the echoes, the strongest first. */
const BESIDE = 4;
/** The books whose strongest parallel comes in wording too. */
const PARALLELS = 2;

/** The echoes whose passages come in wording: the strongest, and of the books that tell the same the strongest chapter. */
export function inWording(echoes: readonly Heard[]): Heard[] {
  const parallels = echoes.filter(({parallel}) => parallel);
  const first = parallels.filter(
    ({to}, i) =>
      parallels.findIndex(other => bookOf(other.to) === bookOf(to)) === i,
  );
  const chosen = new Set([
    ...echoes.filter(({parallel}) => !parallel).slice(0, BESIDE),
    ...first.slice(0, PARALLELS),
  ]);
  return echoes.filter(echo => chosen.has(echo));
}

/** The texts whose verses echo one another. */
const echoTexts = (refs: readonly string[]) => [
  ...new Set(refs.map(ref => (inNT(ref) ? 'tagnt' : 'tahot'))),
];

/** The echoes of a passage, read once for the groups that give them. */
class Echoes {
  private readonly call: Call;
  private readonly ev: Evidence;
  constructor(call: Call, ev: Evidence) {
    this.call = call;
    this.ev = ev;
  }

  readonly heard = once(async () => {
    const {all, verses} = this.ev.passage;
    const sources = [...new Set(all.map(echoSource))];
    const found = await collect((w, at) =>
      linksOf(unbounded(this.call), {refs: all, sources}, w, at),
    );
    // A record that belongs to two chapters comes back as its id the second time.
    const records = (found.links as Json[]).flatMap(({rec}) =>
      typeof rec === 'object' ? [rec] : [],
    );
    return {found, echoes: echoesOf(records, [...verses])};
  });

  /**
   * One reference for each literary unit where the strongest echoes stand. A
   * unit comes once, whatever number of its verses are echoes; those of the
   * passage itself, which the step before gave, stay out.
   */
  private readonly units = once(async (): Promise<string[]> => {
    const echoes = inWording((await this.heard()).echoes);
    if (!echoes.length) return [];
    const own = new Set<string>();
    const {found, texts} = await this.ev.verses();
    unitRefs(found, texts, own);
    const verses = echoes.flatMap(({at}) =>
      toRanges([...new Set(at.map(([, there]) => there))]),
    );
    const there = await collect((w, key) =>
      passage(
        unbounded(this.call),
        {...ALONE, refs: verses, sources: echoTexts(verses), detail: 'text'},
        w,
        key,
      ),
    );
    return unitRefs(
      there,
      (there.passages as Json[]).flatMap(({texts: all = []}) => all),
      own,
    );
  });

  /** The echoes by chapter. */
  group(): Group {
    return {
      field: 'echoes',
      open: async (_, k) => {
        const {found, echoes} = await this.heard();
        return ready(
          k,
          echoes.map((echo, i) =>
            valueItem(
              i,
              'echoes',
              echo,
              sourceIn(found, echoSource(`${echo.to}.1`)),
              true,
            ),
          ),
          draft => {
            list(draft, 'echoes');
            lacks(draft, 'none', (found.none ?? []) as string[]);
          },
        );
      },
    };
  }

  /** The literary units of the strongest chapters in wording. */
  beside(): Group {
    return {
      field: 'beside',
      nested: true,
      open: async (w, k) => {
        const refs = await this.units();
        if (!refs.length) return nothing;
        return passage(
          this.call,
          {
            refs,
            sources: echoTexts(refs),
            context: 'block',
            detail: 'text',
            expect: () => [],
          },
          w,
          k,
        );
      },
    };
  }
}

/** The places where the New Testament takes up the Old; the wording stands in the step `text`. */
const takenUp = (call: Call, ev: Evidence) =>
  quotationGroups(call, ev).filter(({field}) => field !== 'quoted');

/** The cross references of a step: the chapters given, and the links a chapter needs. */
const [CHAPTERS, LINKS] = [10, 2];

const chapterOf = (verse: string) => verse.split('.').slice(0, 2).join('.');

/**
 * Cross references by the chapter they lead to, the chapter with the most
 * first. One link alone says little; several to one chapter seldom meet by
 * chance. Chapters of the passage itself stay out.
 */
export function crossChapters(
  pairs: readonly [here: string, there: string][],
  own: ReadonlySet<string>,
): {to: string; at: [string, string][]}[] {
  const chapters = new Map<string, Map<string, [string, string]>>();
  for (const pair of pairs) {
    const to = chapterOf(pair[1]);
    if (own.has(to)) continue;
    if (!chapters.has(to)) chapters.set(to, new Map());
    chapters.get(to)!.set(pair.join('~'), pair);
  }
  return [...chapters]
    .map(([to, at]) => ({to, at: [...at.values()]}))
    .filter(({at}) => at.length >= LINKS)
    .sort((a, b) => b.at.length - a.at.length)
    .slice(0, CHAPTERS);
}

/**
 * The cross references that start from the passage. Those that only lead to it
 * stand in the files of many other books, and are left to `links`.
 */
function crossGroup(call: Call, ev: Evidence): Group {
  const id = 'openbible-xrefs';
  return {
    field: 'crossrefs',
    open: async (_, k) => {
      const {all, verses} = ev.passage;
      const found = await collect((w, at) =>
        linksOf(
          unbounded(call),
          {refs: all, sources: [id], starting: true},
          w,
          at,
        ),
      );
      const reader = new Reader(unbounded(call));
      const {scheme} = found.src?.[id] ?? {};
      const inReader = (ref: string) =>
        versesOf(reader, parseRef(`${scheme}:${ref}`));
      const starting = await Promise.all(
        (found.links as Json[])
          .filter(({rec}) => typeof rec === 'object')
          .map(async ({rec}): Promise<[string, string][]> => {
            const here = await inReader(refOf(rec.a.n));
            return here.some(verse => verses.has(verse))
              ? [[toRanges(here).join(', '), refOf(rec.b.n)]]
              : [];
          }),
      );
      const own = new Set([...verses].map(chapterOf));
      // Each book there costs a read: only of the chapters that are given.
      const chapters = await Promise.all(
        crossChapters(starting.flat(), own).map(async ({at}) => {
          const places = await Promise.all(
            at.map(async ([here, there]): Promise<[string, string]> => {
              const ranges = toRanges(await inReader(there));
              return [here, ranges.join(', ') || there];
            }),
          );
          return {to: chapterOf(places[0][1]), at: places};
        }),
      );
      return ready(
        k,
        chapters.map((chapter, i) =>
          valueItem(i, 'crossrefs', chapter, [sourceIn(found, id)], true),
        ),
        draft => {
          list(draft, 'crossrefs');
          lacks(draft, 'none', (found.none ?? []) as string[]);
        },
      );
    },
  };
}

/** The leads to other passages. An explanation opens those that help; a guided study has the strongest in wording. */
function scriptureGroups(call: Call, ev: Evidence, kind: Kind): Group[] {
  const lesson = kind === 'explanation';
  const heard = new Echoes(call, ev);
  const quotations = [
    ...(lesson ? [wordingGroup(call, ev)] : []),
    ...takenUp(call, ev),
  ];
  const echoes = [
    heard.group(),
    lesson ? crossGroup(call, ev) : heard.beside(),
  ];
  if (!ev.passage.hebrew.length) return [...quotations, ...echoes];
  const parallels = ev.relations(['step-ot-parallels']);
  return [
    ...quotations,
    {
      field: 'parallels',
      open: async (_, k) => {
        const {found, records, none} = await parallels();
        return ready(k, referenceItems('parallels', found, records), draft => {
          list(draft, 'parallels');
          lacks(draft, 'none', none);
        });
      },
    },
    ...echoes,
  ];
}

/** A word in every lexicon, its relatives and, where asked, its passage and unit. */
const wordTextGroups = (
  call: Call,
  words: readonly string[],
  ev: Evidence | undefined,
): Group[] => [
  entriesGroup(call, words, ['tbesg', 'tflsj']),
  familyGroup(call, words),
  ...(ev ? [textGroups(call, ev)[0], sectionGroup(call, ev)] : []),
];

/** The groups of a step, in the order they are given; `check` ensures the arguments each needs. */
function groupsOf(
  call: Call,
  args: StudyArgs,
  ev: Evidence | undefined,
): Group[] {
  const {kind, step, words} = args;
  const checks = kind === 'translation' && step === 'conclude';
  if (step === 'conclude' && !checks) return [];
  if (checks) return checkGroups(call, ev!);
  if (step === 'whole' || step === 'world')
    return [wordingGroup(call, ev!), sectionGroup(call, ev!)];
  if (step === 'meaning') return meaningGroups(call, args, ev);
  if (kind === 'word') return wordTextGroups(call, words!, ev);
  if (step === 'setting') return settingGroups(call, ev!);
  if (step === 'scripture' || step === 'reading')
    return scriptureGroups(call, ev!, kind);
  return [...textGroups(call, ev!), ...wordGroups(call, ev!)];
}

/** Refuse arguments a kind or step does not take. */
function check({kind, step, refs, words, books}: StudyArgs) {
  if (!hasStep(kind, step))
    throw invalid(
      `step: ${kind} has the steps ${STEPS[kind].join(', ')}${INTERPRETS.includes(kind) ? ', after every step of kind translation for the same refs' : ''}`,
    );
  if (!refs && kind !== 'word')
    throw invalid('refs: name the passage, in every step');
  refs?.forEach(parseRef);
  checkWords(kind, step, words);
  if (books && step !== 'meaning')
    throw invalid('books: only in the step meaning');
  for (const book of books ?? [])
    if (!isBook(book)) throw invalid(`books: unknown book ${book}`);
}

function checkWords(kind: Kind, step: Step, words?: readonly string[]) {
  const word = kind === 'word';
  if (!words && word)
    throw invalid('words: name the word, as strong:<number> or lemma:<word>');
  if (words && !word && step !== 'meaning')
    throw invalid('words: only in the step meaning');
  words?.forEach(checkWord);
}

/** Where a step's evidence resumes: a group, a window of it and a key inside that. */
function resumePoint(k: Key, count: number) {
  const [g, w, ...inner] = k;
  if (typeof g !== 'number' || g < 0 || g >= count || typeof w !== 'string')
    throw invalid('cursor: malformed');
  try {
    return {g, w: JSON.parse(w) ?? undefined, inner};
  } catch {
    throw invalid('cursor: malformed');
  }
}

/** Whether the read bounds let a step open another window. */
const hasRoom = ({stats, bounds}: Call) =>
  stats.bytes < bounds.MAX_READ_BYTES &&
  stats.r2 < bounds.MAX_R2_READS &&
  stats.d1 < bounds.MAX_STEP_LOOKUPS;

/** The part of a response a group writes in. */
const partOf = (draft: Draft, {field, nested}: Group) =>
  nested
    ? new Scope(
        draft,
        `${field}/`,
        draft.field(field, () => new Obj()),
      )
    : draft;

/** The items of the groups from a resume point on; `seen` hears of each item with evidence. */
async function* itemsOf(
  call: Call,
  groups: readonly Group[],
  from: ReturnType<typeof resumePoint>,
  seen: (group: Group) => void,
): AsyncGenerator<Item> {
  let at = from;
  let opened = false;
  while (at.g < groups.length) {
    const {g, w, inner} = at;
    const group = groups[g];
    const opening = JSON.stringify(w ?? null);
    if (opened && !hasRoom(call)) {
      // The next call opens this window.
      const key = [g, opening, ...inner];
      yield {key, load: async () => null, place() {}};
      return;
    }
    opened = true;
    const window = await group.open(w, inner.length ? inner : undefined);
    if (!inner.length)
      yield {
        key: [g, opening],
        load: async () => 'null',
        place: draft => {
          if (window !== nothing) window.start(partOf(draft, group), true);
        },
      };
    const here = JSON.stringify(window.at ?? w ?? null);
    for await (const item of window.items)
      yield {
        key: [g, here, ...item.key],
        load: async () => {
          const text = await item.load();
          if (text !== null) seen(group);
          return text;
        },
        place: (draft, node, intro) =>
          item.place(partOf(draft, group), node, intro),
      };
    if (window.rest) at = {g, w: window.at ?? w, inner: window.rest};
    else if (window.following !== undefined)
      at = {g, w: window.following, inner: []};
    else at = {g: g + 1, w: undefined, inner: []};
  }
}

/** A step's groups as one window: each group's windows follow one another while the read bounds allow. */
export async function study(
  outer: Call,
  args: StudyArgs,
  k: Key | undefined,
): Promise<{window: Window; found: () => boolean}> {
  check(args);
  const {MAX_STEP_READ_BYTES, MAX_STEP_READS} = outer.bounds;
  const call: Call = {
    ...outer,
    bounds: {
      ...outer.bounds,
      MAX_READ_BYTES: MAX_STEP_READ_BYTES,
      MAX_R2_READS: MAX_STEP_READS,
    },
  };
  const {kind, step, refs} = args;
  const plain = step === 'conclude' && kind !== 'translation';
  const ev =
    refs && !plain
      ? new Evidence(call, await resolve(call, refs, kind))
      : undefined;
  const groups = groupsOf(call, args, ev);
  let found = k !== undefined || !groups.some(group => group.primary);
  const from = k
    ? resumePoint(k, groups.length)
    : {g: 0, w: undefined, inner: []};
  return {
    window: {
      start(draft, first) {
        const fields = groups.map(group => group.field);
        if (first && fields.length)
          draft.put(draft.root, 'contents', json(fields));
      },
      items: itemsOf(call, groups, from, group => {
        found ||= !!group.primary;
      }),
    },
    found: () => found || groups.some(group => group.elsewhere?.()),
  };
}
