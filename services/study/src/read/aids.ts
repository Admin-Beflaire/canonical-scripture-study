import {COMPONENTS, EXACT_KEY} from './queries.ts';
import {parseJson} from './formats.ts';
import {locator, prefetch, readAidText, registered} from './ranges.ts';
import {activeScopes, bound} from './scopes.ts';
import type {ReadSession, Row} from './session.ts';
import {
  interrupted,
  limitation,
  withholding,
  type Limitation,
  type ReadError,
} from './states.ts';

/** Aid families and the key method each is prepared with. */
export const AID_FAMILIES = {
  lexicon_entry: 'lexical-keys/1',
  grammar_expansion: 'aid-grammar/1',
  proper_name: 'proper-name-keys/1',
} as const;
const AID_FORMAT = 'aid-amalgam/1';
const PAGE = 20;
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

/** One request per readable aid scope and key, each bound to the scope's basis. */
async function keyRequests(session: ReadSession, keys: AidKey[]) {
  const requests: Record<string, unknown>[] = [];
  const asked: AidKey[] = [];
  const unreadable: Limitation[] = [];
  for (const family of new Set(keys.map(k => k.family))) {
    const scopes = await activeScopes(session, {
      books: null,
      capability: family,
      supportedOnly: true,
    });
    for (const scope of scopes) {
      if (scope.format !== AID_FORMAT) {
        unreadable.push(
          limitation(
            'incompatible_index',
            scope.sourceKey,
            'This Study does not read the format of this index; it needs a rebuild',
          ),
        );
        continue;
      }
      for (const key of keys.filter(k => k.family === family)) {
        asked.push(key);
        requests.push({
          ...bound(scope),
          ...key,
          method_version: AID_FAMILIES[family],
          capability: family,
          after_ordinal: -1,
          limit: PAGE,
        });
      }
    }
  }
  return {requests, asked, unreadable};
}

/** Every page of the requested keys, in request and entry order. */
async function keyRows(session: ReadSession, keys: AidKey[]) {
  const {requests, asked, unreadable} = await keyRequests(session, keys);
  const rows: Row[] = [];
  let pending = requests.map((request, index) => ({request, index}));
  while (pending.length) {
    const page = await session.select(EXACT_KEY, {
      requests: JSON.stringify(pending.map(p => p.request)),
    });
    pending = pending.flatMap(({request, index}, at) => {
      const mine = page.filter(row => Number(row.request_index) === at);
      rows.push(...mine.map(row => ({...row, request_index: index})));
      return Number(mine[0]?.remaining_rows ?? 0) > mine.length
        ? [
            {
              request: {...request, after_ordinal: mine.at(-1)!.ordinal},
              index,
            },
          ]
        : [];
    });
  }
  rows.sort(
    (a, b) =>
      Number(a.request_index) - Number(b.request_index) ||
      Number(a.ordinal) - Number(b.ordinal),
  );
  return {rows, asked, unreadable};
}

/** Whether the index holds less than its whole extent for this key. */
function partial(row: Row) {
  const namespace = parseJson(String(row.namespace)) as {state?: string};
  return (
    namespace.state !== 'available' ||
    !!row.key_gap ||
    !!Number(row.incomplete_rows)
  );
}

type Found = {
  key: AidKey;
  component: string;
  column: Stored['sources'][string];
}[];

/** Why reading stopped, and the keys whose entries are not yet read. */
export interface Stopped {
  error: ReadError;
  unread: AidKey[];
}

/** The stored columns of the entry rows, key by key. A read that cannot happen now stops at
 *  its key, so the keys before it are delivered; the first key's failure is the request's. */
async function columns(
  session: ReadSession,
  keys: AidKey[],
  entries: {key: AidKey; row: Row}[],
  sources: string[] | null,
) {
  const found: Found = [];
  const withheld: Limitation[] = [];
  for (const {key, row} of entries) {
    let stored;
    try {
      stored = await withholding(
        note => withheld.push(note),
        key.key,
        async () => {
          const range = locator(row);
          return range
            ? (parseJson(await readAidText(session, range)) as Stored)
            : null;
        },
      );
    } catch (error) {
      if (!interrupted(error) || key === entries[0].key) throw error;
      const stopped = {error, unread: keys.slice(keys.indexOf(key))};
      return {found: found.filter(f => f.key !== key), withheld, stopped};
    }
    for (const [component, column] of Object.entries(stored?.sources ?? {}))
      if (!sources || sources.includes(column.source_revision_id))
        found.push({key, component, column});
  }
  return {found, withheld, stopped: null};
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
  stopped: Stopped | null;
}> {
  const {rows, asked, unreadable} = await keyRows(session, keys);
  const answered = rows.filter(row => row.namespace !== null);
  const covered = answered.map(row => asked[Number(row.request_index)]);
  const entries = rows
    .filter(row => row.kind === 'entry')
    .map(row => ({key: asked[Number(row.request_index)], row}))
    .sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  // A cache hit needs no object read, so nothing is read ahead of the cache.
  if (!session.words)
    await prefetch(session, registered(entries.map(({row}) => row)));
  const read = await columns(session, keys, entries, sources);
  const gaps = answered
    .filter(partial)
    .map(row =>
      limitation(
        'missing_index',
        asked[Number(row.request_index)].key,
        'The language-aid index is partial for this key, so a missing entry does not prove none exists',
      ),
    );
  return {
    articles: await attributed(session, read.found),
    covered,
    withheld: [...unreadable, ...gaps, ...read.withheld],
    stopped: read.stopped,
  };
}

async function attributed(
  session: ReadSession,
  found: Found,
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
