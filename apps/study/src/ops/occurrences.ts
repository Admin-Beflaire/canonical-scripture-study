/** `occurrences` (Study MCP §2.8): one L7 page of every source, positions as stored. */
import {
  compareLabels,
  comparePart,
  lemmaQuery,
  norm,
  parseIdentifier,
  type ChapterPositions,
  type Position,
} from '@css/contracts/src/data/index.ts';
import {invalid} from '../context.ts';
import {idFilter, lookups} from '../db.ts';
import {
  Arr,
  Obj,
  json,
  SKIP,
  type Draft,
  type Item,
  type Key,
  type Node,
} from '../envelope.ts';
import {
  absence,
  checkKey,
  list,
  page,
  plain,
  putSource,
  sourceOf,
  type Op,
  type Source,
} from './common.ts';

export interface OccurrencesArgs {
  key: string;
  sources?: string[];
}

const FORM =
  'key is form:<word>, lemma:<word> or a registered identifier <ns>:<value>';

/** The search-index key of a host key (D1 §2.8). */
export function searchKey(key: string): string {
  if (key.startsWith('form:')) {
    const form = norm(key.slice(5));
    if (form) return `f:${form}`;
  } else if (key.startsWith('lemma:')) {
    const value = lemmaQuery(key.slice(6));
    if (value) return `l:lemma:${value}`;
  } else
    try {
      parseIdentifier(key);
      return `l:${key}`;
    } catch {
      // Refused below with the accepted form.
    }
  throw invalid(`${JSON.stringify(key)}: ${FORM}`);
}

export const occurrences: Op<OccurrencesArgs> = async (call, args, w, k) => {
  const pg = page(w);
  checkKey(k, [true, false, false, true, true]);
  const key = searchKey(args.key);
  const [rows] = await lookups(call, 'text', [
    ['L7', [idFilter(args.sources), key, pg]],
  ]);
  const items: Item[] = [];
  for (const row of rows) {
    const source = sourceOf(row);
    const hit = {pg: Number(row.pg), np: Number(row.np)};
    let first = true;
    for (const [chapter, positions] of JSON.parse(
      String(row.p),
    ) as ChapterPositions[])
      for (const position of positions) {
        items.push(positionItem(source, hit, chapter, position, first));
        first = false;
      }
  }
  const found = new Set(rows.map(row => String(row.id)));
  return {
    start(draft, first) {
      draft.put(draft.root, 'key', json(key));
      list(draft, 'hits');
      if (first && !pg)
        absence(
          draft,
          rows.length ? [] : [[args.key, 'none']],
          (args.sources ?? []).filter(id => !found.has(id)),
        );
    },
    items: plain(items, k, compare),
    leads: true,
    following: rows.some(row => Number(row.np) > pg + 1) ? pg + 1 : undefined,
  };
};

/** Order of positions: source, native chapter, verse, word index, variant index (the word itself first). */
function compare(a: Key, b: Key): number {
  return (
    (a[0] as number) - (b[0] as number) ||
    compareLabels(a[1] as string, b[1] as string) ||
    comparePart(a[2] as string, b[2] as string) ||
    (a[3] as number) - (b[3] as number) ||
    (a[4] as number) - (b[4] as number)
  );
}

function positionItem(
  source: Source,
  hit: Record<string, unknown>,
  chapter: string,
  position: Position,
  introducesHit: boolean,
): Item {
  return {
    key: [source.no, chapter, position[0], position[1], position[2] ?? -1],
    load: async () => JSON.stringify(position),
    place: (draft: Draft, node: Node, intro: boolean) => {
      const obj = draft.container(`h:${source.no}`, () => {
        const o = new Obj();
        draft.put(o, 'src', json(source.id));
        draft.push(list(draft, 'hits'), o);
        return o;
      });
      if (intro && introducesHit) {
        putSource(draft, source);
        for (const [field, value] of Object.entries(hit))
          draft.introduce(obj, field, json(value));
      }
      if (node === SKIP) return;
      const p = draft.container(`p:${source.no}`, () => {
        const arr = new Arr();
        draft.put(obj, 'p', arr);
        return arr;
      });
      const group = draft.container(`c:${source.no}:${chapter}`, () => {
        const arr = new Arr();
        draft.push(p, arr);
        draft.push(arr, json(chapter));
        const inner = new Arr();
        draft.push(arr, inner);
        return inner;
      });
      draft.push(group, node);
    },
  };
}
