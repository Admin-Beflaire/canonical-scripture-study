/** `occurrences` (Study MCP §2.8): one L7 page of every source, positions as stored. */
import {
  compareLabels,
  comparePart,
  lemma,
  norm,
  parseIdentifier,
  type ChapterPositions,
  type Position,
} from '@css/contracts/src/data/index.ts';
import {invalid} from '../context.ts';
import {idFilter, lookups, type Row} from '../db.ts';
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
  witness?: string;
  counts?: boolean;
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
    const value = lemma(key.slice(6));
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

const declares = (source: Source, witness: string) => {
  const cite = JSON.parse(source.cite) as {w?: Record<string, unknown>};
  return !!cite.w && Object.hasOwn(cite.w, witness);
};

/** The hit header of one source's row, with witness filtering applied to its counts. */
function header(row: Row, witness?: string): Record<string, unknown> {
  const cw =
    row.cw === null
      ? null
      : (JSON.parse(String(row.cw)) as Record<string, number>);
  const c = witness ? (cw ? (cw[witness] ?? 0) : Number(row.c)) : Number(row.c);
  return {
    c,
    ...(cw && !witness ? {cw} : {}),
    pg: Number(row.pg),
    np: Number(row.np),
  };
}

export const occurrences: Op<OccurrencesArgs> = async (call, args, w, k) => {
  const pg = page(w);
  if (args.counts && pg) throw invalid('cursor: malformed');
  checkKey(k, args.counts ? [true] : [true, false, false, true, true]);
  const key = searchKey(args.key);
  const [all] = await lookups(call, 'text', [
    [args.counts ? 'L7counts' : 'L7', [idFilter(args.sources), key, pg]],
  ]);
  const rows = all.filter(
    row => !args.witness || declares(sourceOf(row), args.witness),
  );
  const items: Item[] = [];
  for (const row of rows) {
    const source = sourceOf(row);
    const hit = header(row, args.witness);
    if (args.counts) {
      items.push({
        key: [source.no],
        load: async () => JSON.stringify({src: source.id, ...hit}),
        place: (draft, node, intro) => {
          if (intro) putSource(draft, source);
          draft.push(list(draft, 'hits'), node);
        },
      });
      continue;
    }
    let first = true;
    for (const [chapter, positions] of JSON.parse(
      String(row.p),
    ) as ChapterPositions[])
      for (const position of positions) {
        if (args.witness && position[2] && !position[2].includes(args.witness))
          continue;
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
          all.length ? [] : [[args.key, 'none']],
          (args.sources ?? []).filter(id => !found.has(id)),
        );
    },
    items: plain(items, k, args.counts ? compareCounts : compare),
    following:
      !args.counts && rows.some(row => Number(row.np) > pg + 1)
        ? pg + 1
        : undefined,
  };
};

/** Order of count headers: source. */
const compareCounts = (a: Key, b: Key) => (a[0] as number) - (b[0] as number);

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
    key: [source.no, chapter, position[0], position[1], position[3] ?? -1],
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
