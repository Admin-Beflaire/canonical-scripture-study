/** The sole lookup statements used by Study, with catalogue-first access. */
const filter = '(?1 IS NULL OR s.id IN (SELECT value FROM json_each(?1)))';
const keyList = (column: string, param: number) =>
  `t.${column} IN (SELECT value FROM json_each(?${param}))`;

function joined(
  table: string,
  columns: string,
  key: string,
  source: string,
  order: string,
): string {
  return `SELECT s.source_no, s.id, s.kind, s.scheme, s.cite, ${columns}
FROM source s CROSS JOIN ${table} t ON t.source_no = s.source_no AND ${key}
WHERE ${source} AND ${filter}
ORDER BY s.source_no, ${order}`;
}

/**
 * Binding order: L1 source ids; L2 ids/chapters; L3 ids/chapters/scheme;
 * L4 units; L5 ids/keys/page; L6 ids/chapter; L6p ids/chapter/pages/source id;
 * L7 and L7counts ids/key/page. All lists are JSON arrays; null ids means all.
 */
export const LOOKUPS = {
  L1: 'SELECT source_no, id, kind, scheme, division, cite, ident, rights, since FROM source WHERE ?1 IS NULL OR id IN (SELECT value FROM json_each(?1)) ORDER BY source_no',
  L2: joined(
    'passage',
    't.ch, t.kind AS passage_kind, t.v',
    `${keyList('ch', 2)} AND t.kind IN ('b','r')`,
    "s.kind = 'text'",
    't.ch, t.kind',
  ),
  L3: joined(
    'passage',
    't.ch, t.kind AS passage_kind, t.v',
    `${keyList('ch', 2)} AND t.kind IN ('b','n')`,
    "s.kind = 'text' AND s.scheme = ?3",
    't.ch, t.kind',
  ),
  L4: 'SELECT unit, name, r, sub, links, by FROM literary_unit WHERE unit IN (SELECT value FROM json_each(?1)) ORDER BY unit',
  L5: joined(
    'entry',
    't.k, t.pg, t.np, t.c, t.v',
    `${keyList('k', 2)} AND t.pg = ?3`,
    "s.kind IN ('aid','support')",
    't.k, t.pg',
  ),
  L6: joined(
    'passage_ref',
    't.ch, t.pg, t.np, t.dir, t.v',
    't.ch = ?2 AND t.pg = 0',
    "s.kind IN ('relation','support','aid')",
    't.ch, t.pg',
  ),
  L6p: joined(
    'passage_ref',
    't.ch, t.pg, t.np, t.dir, t.v',
    `t.ch = ?2 AND ${keyList('pg', 3)}`,
    's.id = ?4',
    't.ch, t.pg',
  ),
  L7: joined(
    'search',
    't.k, t.pg, t.np, t.c, t.cw, t.p',
    't.k = ?2 AND t.pg = ?3',
    "s.kind = 'text'",
    't.k, t.pg',
  ),
  L7counts: joined(
    'search',
    't.k, t.pg, t.np, t.c, t.cw',
    't.k = ?2 AND t.pg = ?3',
    "s.kind = 'text'",
    't.k, t.pg',
  ),
} as const;

export const WITHDRAW = 'DELETE FROM source WHERE source_no = ?1';
export const PUBLISH = `INSERT INTO source (source_no, id, kind, scheme, division, cite, ident, rights, since)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
ON CONFLICT (source_no) DO UPDATE SET cite = excluded.cite, ident = excluded.ident, rights = excluded.rights
WHERE (cite, ident, rights) IS NOT (excluded.cite, excluded.ident, excluded.rights)`;
