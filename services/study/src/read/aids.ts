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

/** One stored row of the shared aid rows, with the requested keys that point at it. */
interface Entry {
  keys: AidKey[];
  row: Row;
}
type Column = {
  e: number;
  keys: AidKey[];
  component: string;
  column: Stored['sources'][string];
};

/** An article and its place: entry row `e`, article `n` of that row. */
export interface Placed {
  article: Article;
  e: number;
  n: number;
}

/** Why reading stopped, and the first entry row not read. */
export interface Stopped {
  error: ReadError;
  e: number;
}

/** The entry rows in the order of the requested keys; one row is read once. */
function entryRows(keys: AidKey[], asked: AidKey[], rows: Row[]): Entry[] {
  const found = new Map<string, Entry>();
  rows
    .filter(row => row.kind === 'entry')
    .map(row => ({key: asked[Number(row.request_index)], row}))
    .sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key))
    .forEach(({key, row}) => {
      const place = `${row.object_id} ${row.byte_start} ${row.byte_length}`;
      const entry = found.get(place) ?? {keys: [], row};
      entry.keys.push(key);
      found.set(place, entry);
    });
  return [...found.values()];
}

/** The stored columns of the entry rows from `from`. A read that cannot happen now stops at
 *  its row, so the rows before it are delivered; the first row's failure is the request's. */
async function columns(
  session: ReadSession,
  entries: Entry[],
  from: number,
  sources: string[] | null,
) {
  const found: Column[] = [];
  const withheld: Limitation[] = [];
  for (let e = from; e < entries.length; e++) {
    const {keys, row} = entries[e];
    let stored;
    try {
      stored = await withholding(
        note => withheld.push(note),
        keys[0].key,
        async () => {
          const range = locator(row);
          return range
            ? (parseJson(await readAidText(session, range)) as Stored)
            : null;
        },
      );
    } catch (error) {
      if (!interrupted(error) || e === from) throw error;
      return {found, withheld, stopped: {error, e}};
    }
    for (const [component, column] of Object.entries(stored?.sources ?? {}))
      if (!sources || sources.includes(column.source_revision_id))
        found.push({e, keys, component, column});
  }
  return {found, withheld, stopped: null};
}

/** The shared rows' articles for the requested keys, one column per eligible source that
 *  has an entry, read from entry row `from`; absent per-source cells are not reported.
 *  `covered` names the keys an active index answered, so an unindexed key is not an empty
 *  one. */
export async function aidArticles(
  session: ReadSession,
  keys: AidKey[],
  sources: string[] | null,
  from: number,
): Promise<{
  articles: Placed[];
  covered: AidKey[];
  withheld: Limitation[];
  stopped: Stopped | null;
}> {
  const {rows, asked, unreadable} = await keyRows(session, keys);
  const answered = rows.filter(row => row.namespace !== null);
  const covered = answered.map(row => asked[Number(row.request_index)]);
  const entries = entryRows(keys, asked, rows);
  // A cache hit needs no object read, so nothing is read ahead of the cache.
  if (!session.words)
    await prefetch(session, registered(entries.slice(from).map(e => e.row)));
  const read = await columns(session, entries, from, sources);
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
  found: Column[],
): Promise<Placed[]> {
  if (!found.length) return [];
  const rows: Row[] = await session.select(COMPONENTS, {
    ids: JSON.stringify([...new Set(found.map(f => f.component))]),
  });
  const eligible = new Map(rows.map(row => [row.id, row]));
  const counts = new Map<number, number>();
  return found.flatMap(({e, keys, component, column}) => {
    const row = eligible.get(component);
    if (!row) return [];
    return column.articles.flatMap(article => {
      const key = keys.find(k => (article.keys as string[]).includes(k.key));
      if (!key) return [];
      const n = counts.get(e) ?? 0;
      counts.set(e, n + 1);
      return [
        {
          e,
          n,
          article: {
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
          },
        },
      ];
    });
  });
}
