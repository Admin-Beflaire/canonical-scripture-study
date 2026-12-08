import {
  aidArticles,
  type AidKey,
  type Article,
  type Placed,
  type Stopped,
} from '../read/aids.ts';
import {isIdentifier} from '../read/bytes.ts';
import type {ReadSession} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {BatchBuilder, textParts, type Batch} from '../results/batch.ts';
import {
  continueAt,
  positionCheck,
  resumedPosition,
} from '../results/continuation.ts';

export const AID_LOOKUPS = [
  'lexicon',
  'lexicon_entry',
  'grammar_info',
  'proper_name',
] as const;
export interface AidWorkload {
  mode: string;
  depth: string;
  language: string;
  lookup: string;
  key: string;
  sources: string[] | null;
}

const LANGUAGES = ['hebrew', 'aramaic', 'greek'] as const;

const LOOKUP = {
  lexicon_entry: 'lexicon',
  grammar_expansion: 'grammar_info',
  proper_name: 'proper_name',
} as const;
export const lookupName = (family: AidKey['family']) => LOOKUP[family];

/** A complete disambiguated Strong tag in the form the name index stores, or null. */
export function nameTag(key: string): string | null {
  const match = key.trim().match(/^([HG])(\d{1,5})([A-Z]?)$/i);
  return match
    ? match[1].toUpperCase() + match[2].padStart(4, '0') + match[3]
    : null;
}

export const nameKey = (tag: string): AidKey => ({
  family: 'proper_name',
  language: tag.startsWith('G') ? 'greek' : 'hebrew',
  key: tag,
});

/** A tag, or the exact entry ID a name citation gives. */
function nameKeys(key: string): AidKey[] {
  const tag = nameTag(key);
  if (tag) return [nameKey(tag)];
  if (!key.includes(':'))
    throw new ReadError(
      'invalid_request',
      'Use a disambiguated Strong tag, such as G2264G',
    );
  return ['hebrew', 'greek'].map(language => ({
    family: 'proper_name',
    language,
    key,
  }));
}

/** The index keys of a host's aid lead. */
export function aidKeys(lookup: string, rawKey: string): AidKey[] {
  if (!isIdentifier(rawKey, 256))
    throw new ReadError('invalid_request', 'Invalid language-aid lookup key');
  const key = rawKey.trim();
  if (lookup === 'proper_name') return nameKeys(key);
  if (lookup === 'lexicon') {
    const match = key.match(/^([HG])(\d{1,5})$/i);
    if (!match)
      throw new ReadError(
        'invalid_request',
        'Use a Strong number such as H7307 or G3686',
      );
    const prefix = match[1].toUpperCase();
    return (prefix === 'H' ? ['hebrew', 'aramaic'] : ['greek']).map(
      language => ({
        family: 'lexicon_entry',
        language,
        key: prefix + match[2].padStart(4, '0'),
      }),
    );
  }
  const family =
    lookup === 'grammar_info' ? 'grammar_expansion' : 'lexicon_entry';
  const keys =
    family === 'grammar_expansion'
      ? [...new Set([key, key.replace(/^[HA](?=[A-Z])/, '')])]
      : [key];
  return LANGUAGES.flatMap(language =>
    keys.map(k => ({family, language, key: k}) as AidKey),
  );
}

const INDEX_ENTRY = /^oshb-lexical-index:([0-9a-f]{40}):/;

/** The article keys a lexical-index entry points to, from its own source references. */
function linkedEntries({entry_id, lookup}: Article) {
  const commit = entry_id.match(INDEX_ENTRY)?.[1];
  if (!commit || !Array.isArray(lookup.references)) return {};
  const keys = (lookup.references as unknown[][]).flatMap(([id]) =>
    id ? [`oshb-bdb:${commit}:${id}`] : [],
  );
  return keys.length ? {linked_entry_keys: [...new Set(keys)]} : {};
}

/** One attributed entry; distinct entries and homonyms stay separate. */
function addArticle(
  builder: BatchBuilder,
  article: Article,
  skip: number,
): number | null {
  const lookup = lookupName(article.family);
  const left = builder.add(
    {
      kind: 'language_aid',
      lookup,
      key: article.key,
      source_revision_id: article.source_revision_id,
      attribution: article.attribution,
      work: article.work,
      edition: article.edition,
      entry_id: article.entry_id,
      details: article.lookup,
      ...linkedEntries(article),
    },
    textParts('body', article.body),
    skip,
  );
  // The exact entry, reopened by the same lookup with its ID as the key.
  if (left === null)
    builder.cite({
      source_revision_id: article.source_revision_id,
      lookup: lookup === 'lexicon' ? 'lexicon_entry' : lookup,
      key: article.entry_id,
    });
  return left;
}

/** The first entry row, article of that row and part of that article not delivered. */
export type AidPosition = {e: number; n: number; k: number};

/** Adds the entries from `at`; where they continue, or null when none is left. */
export function addArticles(
  builder: BatchBuilder,
  found: {articles: Placed[]; stopped: Stopped | null},
  at: AidPosition,
): AidPosition | null {
  for (const {article, e, n} of found.articles) {
    if (e === at.e && n < at.n) continue;
    const skip = e === at.e && n === at.n ? at.k : 0;
    const left = addArticle(builder, article, skip);
    if (left !== null) return {e, n, k: left};
  }
  // Reading that stopped continues at the first entry row not read.
  return found.stopped ? {e: found.stopped.e, n: 0, k: 0} : null;
}

const bounded = (v: unknown) =>
  Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < 1e5;
const check = positionCheck({e: bounded, n: bounded, k: bounded});

/** A bounded lookup in the shared aid rows of the active data. */
export async function aidBatch(
  session: ReadSession,
  w: AidWorkload,
  token: string | null,
  guidance: string,
  notes: Limitation[] = [],
): Promise<Batch> {
  const keys = aidKeys(w.lookup, w.key);
  const resumed = await resumedPosition<AidPosition>(token, w, 'aid', check);
  const at = resumed ?? {e: 0, n: 0, k: 0};
  const builder = new BatchBuilder(session, notes);
  const found = await aidArticles(session, keys, w.sources, at.e);
  const {articles, covered, withheld, stopped} = found;
  builder.limit(...withheld);
  if (stopped)
    builder.limit(
      limitation(stopped.error.state, w.key, stopped.error.message),
    );
  if (!covered.length)
    builder.limit(
      limitation(
        'missing_index',
        w.key,
        'No active readable language-aid index covers this lookup',
      ),
    );
  else if (!resumed && !stopped && !articles.length && !withheld.length)
    builder.limit(
      limitation('missing_evidence', w.key, 'No entry for this key'),
    );
  const next = addArticles(builder, found, at);
  return builder.finish(w, {
    delivered: {lookup: w.lookup, key: w.key, sources: w.sources},
    continuation: await continueAt(w, 'aid', next),
    guidance,
  });
}
