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
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {BatchBuilder, type Batch} from '../results/batch.ts';
import {continueAt, resumedPosition} from '../results/continuation.ts';
import {addArticle} from './aids.ts';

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
const MAX_AID_KEYS = 8;

/** Occurrences left (null from the start, false when exhausted) and linked aids left. */
type Cursor = {
  h: SearchCursor | null | false;
  a: AidKey[];
  n: number;
  k: number;
};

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

function check(pos: unknown, key: unknown) {
  const p = pos as Cursor;
  return (
    key === null &&
    !!p &&
    Object.keys(p).sort().join(',') === 'a,h,k,n' &&
    searchCursor(p.h) &&
    natural(p.n) &&
    natural(p.k) &&
    Array.isArray(p.a) &&
    p.a.length <= MAX_AID_KEYS &&
    p.a.every(
      a =>
        (a.family === 'lexicon_entry' || a.family === 'grammar_expansion') &&
        isIdentifier(a.language, 32) &&
        isIdentifier(a.key, 64),
    )
  );
}

/** The lexicon and grammar keys a hit's own source analysis names. */
function linkedKeys(hit: SearchHit): AidKey[] {
  const d = hit.details;
  const tags = String(d.dStrongs ?? d['dStrongs = Grammar'] ?? d.strongs ?? '');
  const lexical = [...tags.matchAll(/([HG])(\d{4,5})/g)]
    .filter(m => !(m[1] === 'H' && m[2].startsWith('9')))
    .map(m => ({prefix: m[1], key: m[1] + m[2]}));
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
    ...lexical.map(({prefix, key}) => ({
      family: 'lexicon_entry' as const,
      language: prefix === 'G' ? 'greek' : language,
      key,
    })),
    ...codes.map(code => ({family: 'grammar_expansion' as const, ...code})),
  ];
}

const lookupName = (key: AidKey) =>
  key.family === 'lexicon_entry' ? 'lexicon' : 'grammar_info';

/** The distinct linked keys of a page of hits, the focused family first. */
function pageKeys(hits: SearchHit[], first: AidKey['family']): AidKey[] {
  const keys = new Map<string, AidKey>();
  for (const key of hits.flatMap(linkedKeys))
    keys.set(`${key.family}:${key.language}:${key.key}`, key);
  return [...keys.values()]
    .sort((a, b) => Number(b.family === first) - Number(a.family === first))
    .slice(0, MAX_AID_KEYS);
}

/** Adds occurrences until the batch is full; returns where they continue. */
function addHits(
  builder: BatchBuilder,
  result: SearchResult,
): SearchCursor | false {
  for (const hit of result.hits) {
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
          lookup: lookupName(key),
          key: key.key,
        })),
      },
      [],
    );
    if (left !== null) return resume;
    builder.cite(hit.native_reference);
  }
  return result.next ?? false;
}

async function addAids(
  session: ReadSession,
  builder: BatchBuilder,
  cursor: Cursor,
) {
  const {articles, withheld} = await aidArticles(session, cursor.a, null);
  builder.limit(...withheld);
  for (; cursor.n < articles.length; cursor.n++, cursor.k = 0) {
    const left = addArticle(builder, articles[cursor.n], cursor.k);
    if (left !== null) {
      cursor.k = left;
      return;
    }
  }
  cursor.a = [];
  cursor.n = 0;
}

function checkWorkload(w: WordWorkload) {
  const lookups: readonly string[] = [
    ...SUPPORTED_LOOKUPS,
    ...UNSUPPORTED_LOOKUPS,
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
    lookup: w.lookup as LookupKind,
    key: w.key.trim(),
    sources: w.sources,
    after,
    limit: HITS,
  });
}

/** The entries to attach to a first page; none for an occurrences-only or grammar search. */
function attached(w: WordWorkload, hits: SearchHit[]): AidKey[] {
  if (w.focus === 'occurrences' || w.lookup === 'grammar') return [];
  const grammar =
    w.focus === 'grammar' || (!w.focus && w.mode === 'word_analysis');
  return pageKeys(hits, grammar ? 'grammar_expansion' : 'lexicon_entry');
}

/** Adds the occurrences and the pending entries; a focused lexicon or grammar study gets
 *  the entries first. */
async function addPage(
  session: ReadSession,
  w: WordWorkload,
  builder: BatchBuilder,
  cursor: Cursor,
  result: SearchResult | null,
) {
  const aidsFirst = w.focus === 'lexicon' || w.focus === 'grammar';
  if (aidsFirst && cursor.a.length) await addAids(session, builder, cursor);
  if (result) cursor.h = addHits(builder, result);
  if (!aidsFirst && cursor.a.length) await addAids(session, builder, cursor);
}

/** One page of occurrences and, on the first batch, the entries their analyses name. */
async function page(
  session: ReadSession,
  adapter: SearchAdapter,
  w: WordWorkload,
  builder: BatchBuilder,
  cursor: Cursor,
  first: boolean,
) {
  const result =
    cursor.h === false ? null : await search(session, adapter, w, cursor.h);
  if (result) builder.limit(...result.limitations);
  if (first && result) cursor.a = attached(w, result.hits);
  await addPage(session, w, builder, cursor, result);
  // Only a searched extent without matches is "no match"; a withheld hit is not.
  if (
    result &&
    result.searched.length &&
    result.searched.every(entry => !entry.matches)
  )
    builder.limit(
      limitation(
        'no_match',
        w.key,
        'No occurrence in the searched extent listed in searched_scope',
      ),
    );
  return result?.searched ?? [];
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
  if (w.focus === 'names')
    builder.limit(
      limitation(
        'unsupported_capability',
        'names',
        'No proper-name data is in the active data yet',
      ),
    );
  const resumed = await resumedPosition<Cursor>(token, w, 'words', check);
  const cursor = resumed ?? {h: null, a: [], n: 0, k: 0};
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
