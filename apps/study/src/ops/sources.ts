/** `sources` (Study MCP §2.9): both catalogues through L1, ordered by source number. */
import {Leaf} from '../envelope.ts';
import {idFilter, lookups, type Row} from '../db.ts';
import {SOURCE_USES, isRuled} from '../guidance.ts';
import {
  absence,
  checkKey,
  creditField,
  list,
  plain,
  type Op,
} from './common.ts';

export interface SourcesArgs {
  ids?: string[];
  kinds?: ('text' | 'aid' | 'support' | 'relation')[];
}

const raw = (row: Row, column: string) =>
  `${JSON.stringify(column)}:${row[column] === null ? 'null' : String(row[column])}`;

/** `use`, `credit` and `rules`, for the sources that have them. */
const use = (id: string, cite: string) => [
  ...(Object.hasOwn(SOURCE_USES, id)
    ? [`"use":${JSON.stringify(SOURCE_USES[id])}`]
    : []),
  ...creditField(id, cite),
  ...(isRuled(id) ? ['"rules":true'] : []),
];

export const sources: Op<SourcesArgs> = async (call, {ids, kinds}, _w, k) => {
  checkKey(k, [true]);
  const wanted = (kind: string) => !kinds || kinds.includes(kind as never);
  const dbs = (['text', 'saids'] as const).filter(db =>
    db === 'text'
      ? wanted('text')
      : ['aid', 'support', 'relation'].some(wanted),
  );
  const rows = (
    await Promise.all(
      dbs.map(db => lookups(call, db, [['L1', [idFilter(ids)]]])),
    )
  )
    .flat(2)
    .filter(row => wanted(String(row.kind)))
    .sort((a, b) => Number(a.source_no) - Number(b.source_no));
  const found = new Set(rows.map(row => String(row.id)));
  const items = rows.map(row => {
    const fields = [
      `"id":${JSON.stringify(row.id)}`,
      `"kind":${JSON.stringify(row.kind)}`,
      `"scheme":${JSON.stringify(row.scheme)}`,
      `"division":${JSON.stringify(row.division)}`,
      ...use(String(row.id), String(row.cite)),
      raw(row, 'ident'),
      raw(row, 'cite'),
      `"since":${JSON.stringify(row.since)}`,
      ...(ids ? [raw(row, 'rights')] : []),
    ];
    const content = `{${fields.join(',')}}`;
    return {
      key: [Number(row.source_no)],
      load: async () => content,
      place: (draft: import('../envelope.ts').Draft, node: Leaf) =>
        draft.push(list(draft, 'sources'), node),
    };
  });
  return {
    start(draft, first) {
      list(draft, 'sources');
      if (first)
        absence(
          draft,
          [],
          (ids ?? []).filter(id => !found.has(id)),
        );
    },
    items: plain(items, k),
  };
};
