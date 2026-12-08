import {
  COMPONENTS,
  EXACT_KEY,
} from '../../../../schemas/indexes/direct/queries.ts';
import {parseJson} from './formats.ts';
import {locator, prefetch, readAidText} from './ranges.ts';
import {activeScopes, bound} from './scopes.ts';
import type {ReadSession, Row} from './session.ts';
import {withholding, type Limitation} from './states.ts';

/** Aid families and the key method each is prepared with. */
export const AID_FAMILIES = {
  lexicon_entry: 'lexical-keys/1',
  grammar_expansion: 'aid-grammar/1',
} as const;
export type AidFamily = keyof typeof AID_FAMILIES;

export interface AidKey {
  family: AidFamily;
  language: string;
  key: string;
}
export interface Article {
  family: AidFamily;
  key: string;
  language: string;
  source_revision_id: string;
  attribution: unknown;
  entry_id: string;
  work: string;
  edition: string;
  body: string;
  lookup: Record<string, unknown>;
}

interface Stored {
  language: string;
  sources: Record<
    string,
    {source_revision_id: string; articles: Record<string, unknown>[]}
  >;
}

async function keyRows(session: ReadSession, keys: AidKey[]) {
  const requests: Record<string, unknown>[] = [];
  const asked: AidKey[] = [];
  for (const family of new Set(keys.map(k => k.family))) {
    const scopes = await activeScopes(session, {
      books: null,
      capability: family,
      supportedOnly: true,
    });
    for (const scope of scopes)
      for (const key of keys.filter(k => k.family === family)) {
        asked.push(key);
        requests.push({
          ...bound(scope),
          ...key,
          method_version: AID_FAMILIES[family],
          capability: family,
          after_ordinal: -1,
          limit: 20,
        });
      }
  }
  const rows = requests.length
    ? await session.select(EXACT_KEY, {requests: JSON.stringify(requests)})
    : [];
  return {rows, asked};
}

/** The shared rows' articles for each requested key, one column per eligible source that
 *  has an entry; absent per-source cells are not reported. `covered` names the keys an
 *  active index answered, so an unindexed key is not an empty one. */
export async function aidArticles(
  session: ReadSession,
  keys: AidKey[],
  sources: string[] | null,
): Promise<{
  articles: Article[];
  covered: AidKey[];
  withheld: Limitation[];
}> {
  const {rows, asked} = await keyRows(session, keys);
  const covered = rows
    .filter(row => row.namespace !== null)
    .map(row => asked[Number(row.request_index)]);
  const entries = rows.filter(row => row.kind === 'entry');
  // A cache hit needs no object read, so nothing is read ahead of the cache.
  if (!session.words)
    await prefetch(
      session,
      entries.flatMap(row => locator(row) ?? []),
    );
  const found: {
    key: AidKey;
    component: string;
    column: Stored['sources'][string];
  }[] = [];
  const withheld: Limitation[] = [];
  for (const row of entries) {
    const key = asked[Number(row.request_index)];
    const stored = await withholding(
      note => withheld.push(note),
      key.key,
      async () => {
        const range = locator(row);
        return range
          ? (parseJson(await readAidText(session, range)) as Stored)
          : null;
      },
    );
    for (const [component, column] of Object.entries(stored?.sources ?? {}))
      if (!sources || sources.includes(column.source_revision_id))
        found.push({key, component, column});
  }
  return {articles: await attributed(session, found), covered, withheld};
}

async function attributed(
  session: ReadSession,
  found: {key: AidKey; component: string; column: Stored['sources'][string]}[],
): Promise<Article[]> {
  if (!found.length) return [];
  const rows: Row[] = await session.select(COMPONENTS, {
    ids: JSON.stringify([...new Set(found.map(f => f.component))]),
  });
  const eligible = new Map(rows.map(row => [row.id, row]));
  const seen = new Set<string>();
  return found.flatMap(({key, component, column}) => {
    const row = eligible.get(component);
    if (!row) return [];
    return column.articles
      .filter(article => (article.keys as string[]).includes(key.key))
      .filter(article => {
        const id = `${component}:${article.entry_id}`;
        return !seen.has(id) && !!seen.add(id);
      })
      .map(article => ({
        family: key.family,
        key: key.key,
        language: key.language,
        source_revision_id: column.source_revision_id,
        attribution: parseJson(String(row.attribution_json)),
        entry_id: String(article.entry_id),
        work: String(article.work),
        edition: String(article.edition),
        body: String(article.body),
        lookup: article.lookup as Record<string, unknown>,
      }));
  });
}
