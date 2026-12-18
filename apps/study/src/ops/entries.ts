/** `entries` (Study MCP §2.6): L5 for the keys at the window's page, then the article ranges. */
import {
  articleKey,
  entryKey,
  NAMESPACES,
} from '@css/contracts/src/data/index.ts';
import {invalid} from '../context.ts';
import {idFilter, lookups} from '../db.ts';
import {Arr, Obj, SKIP, json, type Draft, type Node} from '../envelope.ts';
import {Reader} from '../evidence.ts';
import {
  absence,
  addressed,
  checkKey,
  list,
  page,
  putSource,
  sourceOf,
  type Addressed,
  type Op,
} from './common.ts';

export interface EntriesArgs {
  keys: string[];
  sources?: string[];
}

const FORM = `a key is <ns>:<value> with ns one of ${NAMESPACES.join(', ')}, or subj:<subject>`;

/** Normalize host keys by the contracts' key function, keeping their order. */
export function normalizeKeys(keys: readonly string[]) {
  const result = new Map<string, string>();
  for (const key of keys) {
    let normal: string;
    try {
      normal = entryKey(key);
    } catch {
      throw invalid(`${JSON.stringify(key)}: ${FORM}`);
    }
    if (!result.has(normal)) result.set(normal, key);
  }
  return result;
}

export const entries: Op<EntriesArgs> = async (call, args, w, k) => {
  const pg = page(w);
  checkKey(k, [true, true, true]);
  const normal = normalizeKeys(args.keys);
  const keys = [...normal.keys()];
  const [rows] = await lookups(call, 'saids', [
    ['L5', [idFilter(args.sources), JSON.stringify(keys), pg]],
  ]);
  rows.sort(
    (a, b) =>
      keys.indexOf(String(a.k)) - keys.indexOf(String(b.k)) ||
      Number(a.source_no) - Number(b.source_no),
  );
  const window: Addressed[] = [];
  const firstOfSource = new Set<number>();
  for (const row of rows) {
    const source = sourceOf(row);
    const position = keys.indexOf(String(row.k));
    const addresses = JSON.parse(String(row.v)) as [string, number, number][];
    addresses.forEach(([part, offset, length], i) => {
      const introducesSource = !firstOfSource.has(source.no);
      firstOfSource.add(source.no);
      window.push({
        key: [position, source.no, i],
        range: {key: articleKey(source.id, part), offset, length},
        place: (draft: Draft, node: Node, intro: boolean) => {
          const entry = draft.container(`e:${position}:${source.no}`, () => {
            const obj = new Obj();
            draft.put(obj, 'k', json(row.k));
            draft.put(obj, 'src', json(source.id));
            draft.push(list(draft, 'entries'), obj);
            return obj;
          });
          if (intro && introducesSource) putSource(draft, source);
          if (intro && i === 0)
            for (const field of ['c', 'pg', 'np'])
              draft.introduce(entry, field, json(row[field]));
          if (node === SKIP) return;
          const a = draft.container(`a:${position}:${source.no}`, () => {
            const arr = new Arr();
            draft.put(entry, 'a', arr);
            return arr;
          });
          draft.push(a, node);
        },
      });
    });
  }
  const found = new Set(rows.map(row => String(row.k)));
  const sources = new Set(rows.map(row => String(row.id)));
  const more = rows.some(row => Number(row.np) > pg + 1);
  return {
    start(draft, first) {
      list(draft, 'entries');
      if (!first || pg) return;
      draft.put(draft.root, 'keys', json(keys));
      absence(
        draft,
        keys
          .filter(key => !found.has(key))
          .map(key => [normal.get(key)!, 'none']),
        (args.sources ?? []).filter(id => !sources.has(id)),
      );
    },
    items: addressed(new Reader(call), window, k),
    following: more ? pg + 1 : undefined,
  };
};
