import {aidArticles, type AidKey} from '../read/aids.ts';
import {isIdentifier} from '../read/bytes.ts';
import {
  exactKeySearch,
  SUPPORTED_LOOKUPS,
  UNSUPPORTED_LOOKUPS,
  type LookupKind,
  type SearchAdapter,
  type SearchCursor,
  type SearchHit,
  type SearchResult,
} from '../read/search.ts';
import type {ReadSession} from '../read/session.ts';
import {
  ReadError,
  interrupted,
  limitation,
  type Limitation,
} from '../read/states.ts';
import {BatchBuilder, type Batch} from '../results/batch.ts';
import {continueAt, resumedPosition} from '../results/continuation.ts';
import {addArticle, lookupName, nameKey} from './aids.ts';

export const EVIDENCE_FOCUS = [
  'lexicon',
  'grammar',
  'names',
  'occurrences',
] as const;
export type EvidenceFocus = (typeof EVIDENCE_FOCUS)[number];

export interface WordWorkload {
  mode: string;
  depth: string;
  language: string;
  lookup: string;
  key: string;
  sources: string[] | null;
  focus?: EvidenceFocus;
}

const HITS = 40;
/** Entry keys waiting for delivery, and keys remembered as delivered, in one continuation. */
const MAX_PENDING = 16;
const MAX_DONE = 48;

/** Occurrences left (null from the start, false when exhausted), the entry keys left, those
 *  already delivered and the position within the pending entries. */
type Cursor = {
  h: SearchCursor | null | false;
  a: string[];
  d: string[];
  n: number;
  k: number;
};

const FAMILIES = {
  l: 'lexicon_entry',
  g: 'grammar_expansion',
  p: 'proper_name',
} as const;
const LANGUAGES = {h: 'hebrew', a: 'aramaic', g: 'greek'} as const;
const PACKED = /^[lgp][hag]:.{1,64}$/;

/** A key as a continuation carries it. */
const pack = ({family, language, key}: AidKey) =>
  `${family === 'proper_name' ? 'p' : family[0]}${language[0]}:${key}`;
const unpack = (packed: string): AidKey => ({
  family: FAMILIES[packed[0] as keyof typeof FAMILIES],
  language: LANGUAGES[packed[1] as keyof typeof LANGUAGES],
  key: packed.slice(3),
});

const natural = (v: unknown) =>
  Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < 1e7;

function searchCursor(h: unknown) {
  if (h === null || h === false) return true;
  const c = h as SearchCursor;
  return (
    Object.keys(c).sort().join(',') === 'language,offset,ordinal,scope' &&
    isIdentifier(c.scope) &&
    isIdentifier(c.language, 32) &&
    natural(c.ordinal) &&
    natural(c.offset)
  );
}

const packedKeys = (v: unknown, max: number) =>
  Array.isArray(v) &&
  v.length <= max &&
  v.every(key => typeof key === 'string' && PACKED.test(key));

function check(pos: unknown, key: unknown) {
  const p = pos as Cursor;
  return (
    key === null &&
    !!p &&
    Object.keys(p).sort().join(',') === 'a,d,h,k,n' &&
    searchCursor(p.h) &&
    natural(p.n) &&
    natural(p.k) &&
    packedKeys(p.a, MAX_PENDING) &&
    packedKeys(p.d, MAX_DONE)
  );
}

/** The lexicon, grammar and name keys a hit's own source analysis names. */
function linkedKeys(hit: SearchHit): AidKey[] {
  const d = hit.details;
  const tags = String(d.dStrongs ?? d['dStrongs = Grammar'] ?? d.strongs ?? '');
  const strongs = [...tags.matchAll(/([HG])(\d{4,5})([A-Z]?)/g)].filter(
    m => !(m[1] === 'H' && m[2].startsWith('9')),
  );
  const hebrew = typeof d.Grammar === 'string' ? d.Grammar : '';
  const language = hebrew.startsWith('A') ? 'aramaic' : 'hebrew';
  const codes = hebrew
    ? hebrew
        .slice(1)
        .split('/')
        .filter(Boolean)
        .map(code => ({language, key: hebrew[0] + code}))
    : [
        ...[...tags.matchAll(/=([A-Z0-9][A-Za-z0-9-]*)/g)].map(m => m[1]),
        ...(typeof d.morphology === 'string' ? [d.morphology] : []),
      ].map(key => ({language: 'greek', key}));
  return [
    ...strongs.map(m => ({
      family: 'lexicon_entry' as const,
      language: m[1] === 'G' ? 'greek' : language,
      key: m[1] + m[2],
    })),
    ...codes.map(code => ({family: 'grammar_expansion' as const, ...code})),
    ...strongs.map(m => nameKey(m[1] + m[2] + m[3])),
  ];
}

/** Whether the hits bring their entries: not for an occurrences-only or grammar search. */
const attaches = (w: WordWorkload) =>
  w.focus !== 'occurrences' && w.lookup !== 'grammar';

/** A focused study, and a name study, get the entries before the occurrences. */
const entriesFirst = (w: WordWorkload) =>
  w.focus ? w.focus !== 'occurrences' : w.lookup === 'proper_name';

function family(w: WordWorkload): AidKey['family'] {
  if (w.focus === 'names' || w.lookup === 'proper_name') return 'proper_name';
  const grammar =
    w.focus === 'grammar' || (!w.focus && w.mode === 'word_analysis');
  return grammar ? 'grammar_expansion' : 'lexicon_entry';
}

/** The hits whose new entry keys fit one continuation, and those keys, focused first. */
function take(
  w: WordWorkload,
  cursor: Cursor,
  hits: SearchHit[],
  seed: string[],
) {
  const keys = new Set(seed);
  const done = new Set(cursor.d);
  let count = 0;
  for (const hit of hits) {
    const added = attaches(w)
      ? linkedKeys(hit)
          .map(pack)
          .filter(key => !done.has(key))
      : [];
    if (count && new Set([...keys, ...added]).size > MAX_PENDING) break;
    for (const key of added) keys.add(key);
    count++;
  }
  const first = Object.entries(FAMILIES).find(([, f]) => f === family(w))![0];
  return {
    count,
    keys: [...keys]
      .sort((a, b) => Number(b[0] === first) - Number(a[0] === first))
      .slice(0, MAX_PENDING),
  };
}

/** Adds occurrences until the batch is full; returns where they continue. */
function addHits(
  builder: BatchBuilder,
  result: SearchResult,
  count: number,
): SearchCursor | false {
  for (const hit of result.hits.slice(0, count)) {
    const {resume, attribution, ...found} = hit;
    const first = !builder.evidence.some(
      item =>
        item.source_revision_id === hit.source_revision_id && item.attribution,
    );
    const left = builder.add(
      {
        kind: 'search_hit',
        ...found,
        ...(first ? {attribution} : {}),
        aid_matches: linkedKeys(hit).map(key => ({
          lookup: lookupName(key.family),
          key: key.key,
        })),
      },
      [],
    );
    if (left !== null) return resume;
    builder.cite(hit.native_reference);
    const source = result.searched.find(
      entry => entry.source_revision_id === hit.source_revision_id,
    );
    if (source) source[`delivered_${hit.reading}`] += 1;
  }
  return result.hits[count]?.resume ?? result.next ?? false;
}

/** Families the pending keys ask for that no active index answers. */
function uncovered(
  w: WordWorkload,
  builder: BatchBuilder,
  keys: AidKey[],
  covered: AidKey[],
) {
  for (const asked of new Set(keys.map(key => key.family))) {
    // Most words are no names, so only a question about names reports a missing index.
    if (asked === 'proper_name' && family(w) !== 'proper_name') continue;
    if (!covered.some(key => key.family === asked))
      builder.limit(
        limitation(
          'missing_index',
          lookupName(asked),
          'No active readable index covers these words',
        ),
      );
  }
}

/** Delivers the pending entries. Those an interrupted read did not reach stay pending. */
async function addAids(
  session: ReadSession,
  w: WordWorkload,
  builder: BatchBuilder,
  cursor: Cursor,
) {
  if (!cursor.a.length) return;
  const keys = cursor.a.map(unpack);
  let found;
  try {
    found = await aidArticles(session, keys, null);
  } catch (error) {
    if (!interrupted(error)) throw error;
    builder.limit(limitation(error.state, 'language aids', error.message));
    return;
  }
  const {articles, covered, withheld, stopped} = found;
  builder.limit(...withheld);
  uncovered(w, builder, keys, covered);
  if (stopped)
    builder.limit(
      limitation(stopped.error.state, 'language aids', stopped.error.message),
    );
  for (; cursor.n < articles.length; cursor.n++, cursor.k = 0) {
    const left = addArticle(builder, articles[cursor.n], cursor.k);
    if (left !== null) {
      cursor.k = left;
      return;
    }
  }
  const unread = stopped?.unread.map(pack) ?? [];
  const done = cursor.a.filter(key => !unread.includes(key));
  cursor.d = [...cursor.d, ...done].slice(-MAX_DONE);
  cursor.a = unread;
  // The position counts within the keys that are still pending.
  cursor.n = unread.length ? cursor.n - articles.length : 0;
  cursor.k = unread.length ? cursor.k : 0;
}

function checkWorkload(w: WordWorkload) {
  const lookups: readonly string[] = [
    ...SUPPORTED_LOOKUPS,
    ...UNSUPPORTED_LOOKUPS,
    'proper_name',
  ];
  if (!lookups.includes(w.lookup))
    throw new ReadError(
      'invalid_request',
      `Unknown lookup "${w.lookup}"; use word, form, lemma or grammar`,
    );
  if (typeof w.key !== 'string' || !w.key.trim())
    throw new ReadError('invalid_request', 'A search lead needs a key');
  if (w.sources && !w.sources.every(s => isIdentifier(s)))
    throw new ReadError(
      'invalid_request',
      'Sources are source revision IDs as listed by the study tool',
    );
}

function search(
  session: ReadSession,
  adapter: SearchAdapter,
  w: WordWorkload,
  after: SearchCursor | null,
) {
  return adapter.search(session, {
    // A name study searches the occurrences of its complete tag.
    lookup: (w.lookup === 'proper_name' ? 'lemma' : w.lookup) as LookupKind,
    key: w.key.trim(),
    sources: w.sources,
    after,
    limit: HITS,
  });
}

/** Entries still pending from an earlier batch come first, before the search uses the
 *  allowance; then one page of occurrences with the entries it names for the first time. */
async function page(
  session: ReadSession,
  adapter: SearchAdapter,
  w: WordWorkload,
  builder: BatchBuilder,
  cursor: Cursor,
  first: boolean,
) {
  await addAids(session, w, builder, cursor);
  if (cursor.h === false) return [];
  const result = await search(session, adapter, w, cursor.h);
  builder.limit(...result.limitations);
  if (!cursor.a.length) {
    const seed =
      first && w.lookup === 'proper_name' ? [pack(nameKey(w.key))] : [];
    const {count, keys} = take(w, cursor, result.hits, seed);
    cursor.a = keys;
    if (entriesFirst(w)) await addAids(session, w, builder, cursor);
    cursor.h = addHits(builder, result, count);
    if (!entriesFirst(w)) await addAids(session, w, builder, cursor);
  }
  // Only a completely searched extent without matches is "no match"; a gap is not.
  const empty = result.searched.every(
    entry => !entry.matches && entry.state === 'searched',
  );
  if (result.searched.length && empty)
    builder.limit(
      limitation(
        'no_match',
        w.key,
        'No occurrence in the searched extent listed in searched_scope',
      ),
    );
  return result.searched;
}

/** Exact word, form, lemma or grammar occurrences through the search interface. */
export async function wordBatch(
  session: ReadSession,
  w: WordWorkload,
  token: string | null,
  guidance: string,
  notes: Limitation[] = [],
  adapter: SearchAdapter = exactKeySearch,
): Promise<Batch> {
  checkWorkload(w);
  const builder = new BatchBuilder(session, notes);
  const delivered = {lookup: w.lookup, key: w.key, sources: w.sources};
  if ((UNSUPPORTED_LOOKUPS as readonly string[]).includes(w.lookup)) {
    builder.limit(
      limitation(
        'unsupported_capability',
        w.lookup,
        'Phrase, proximity and fuzzy search are not offered; the query was not changed',
      ),
    );
    return builder.finish(w, {delivered, continuation: null, guidance});
  }
  const resumed = await resumedPosition<Cursor>(token, w, 'words', check);
  const cursor = resumed ?? {h: null, a: [], d: [], n: 0, k: 0};
  const searched = await page(session, adapter, w, builder, cursor, !resumed);
  return builder.finish(w, {
    delivered,
    searched,
    continuation: await continueAt(
      w,
      'words',
      cursor.h !== false || cursor.a.length ? cursor : null,
    ),
    guidance,
  });
}
