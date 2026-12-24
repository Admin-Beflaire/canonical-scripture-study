import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {
  LOOKUPS,
  preparationSpec,
  addressFor,
  articleKey,
  buildAidRows,
  buildPassageRows,
  correctedKeys,
  correctedWord,
  buildSearchRows,
  entryKey,
  buildUnitRows,
  changeDivision,
  changeScheme,
  indexSource,
  loadDivision,
  overlappingPages,
  referenceIntervals,
  refreshCatalogue,
  removeSourceRows,
  BOOKS,
  schemeSections,
  serializeObject,
  verifyAddress,
  withdraw,
} from '../src/data/index.ts';
import type {
  CheckedBuild,
  Division,
  DivisionStores,
  Form,
  IndexDatabase,
  IndexRows,
  MapLine,
  SchemeMaps,
  SourceManifest,
  SqlValue,
  TextPart,
  VerseList,
} from '../src/data/index.ts';

const list: VerseList = {
  Gen: [
    ['1', ['1', '2', '3', '4']],
    ['2', ['1']],
  ],
  Ps: [['51', ['0', '1', '2']]],
};
const nativeMap: MapLine[] = [
  {n: 'Gen.1.2', r: 'Gen.1.1'},
  {n: 'Gen.1.1', r: 'Gen.1.2'},
  {n: 'Gen.1.3', i: 1, nw: [0, 1], r: 'Gen.1.3'},
  {n: 'Gen.1.3', i: 2, nw: [1, 2], r: 'Gen.1.4'},
  {n: 'Gen.1.4', r: 'Gen.1.4'},
  {n: 'Gen.1.5', r: null},
  {n: 'Ps.51.1', r: 'Ps.51.0'},
  {n: 'Ps.51.2', r: 'Ps.51.1'},
  {n: 'Ps.51.3', r: 'Ps.51.2'},
];
const maps: SchemeMaps = new Map([['test-map', nativeMap]]);
const date = '2026-01-01';
const division: Division = {
  id: 'test-div',
  scheme: 'test-map',
  units: [
    {
      u: 'test-div:Gen.1.1',
      name: 'First',
      r: [['Gen.1.1', 'Gen.1.5']],
      sub: [
        {
          name: 'Overlap',
          r: [
            ['Gen.1.1', 'Gen.1.2'],
            ['Gen.1.5', 'Gen.1.5'],
          ],
          by: 'T',
        },
      ],
      links: [{u: 'test-div:Gen.2.1', name: 'Next', by: 'T'}],
      by: 'T',
    },
    {
      u: 'test-div:Gen.2.1',
      name: 'Second',
      r: [['Gen.2.1', 'Gen.2.1']],
      by: 'T',
    },
  ],
};

const parts: TextPart[] = [
  {
    chapter: 'Gen.1',
    bytes: serializeObject([
      {form: 'heading', record: {r: 'Gen.1.1', k: 'h', b: 'Title'}},
      {form: 'heading', record: {r: 'Gen.1.1', k: 'h', b: 'Subtitle'}},
      {
        form: 'verse',
        record: {
          r: 'Gen.1.1',
          w: [
            {
              t: 'λόγος',
              lem: 'λόγος',
              l: ['strong:G1'],
              rc: 1,
              v: [{w: ['B'], t: 'λογος', l: ['strong:G1']}],
              a: [{l: ['strong:G9'], by: 'T'}],
            },
          ],
        },
      },
      {form: 'trailing', record: {r: 'Gen.1.1', k: 't', b: 'Trailing'}},
      {
        form: 'verse',
        record: {
          r: 'Gen.1.2',
          w: Array.from({length: 1000}, () => ({
            t: 'λογος',
            lem: 'λογος',
            l: ['strong:G1'],
            w: ['A'],
          })),
        },
      },
      {
        form: 'verse',
        record: {
          r: 'Gen.1.3',
          w: [{t: 'אֱלֹהִֽים', lem: 'אֱלֹהִים', l: ['strong:H1']}, {t: 'ב'}],
        },
      },
      {form: 'verse', record: {r: 'Gen.1.5', w: [{t: 'Native'}]}},
    ]),
  },
  {
    chapter: 'Gen.2',
    bytes: serializeObject([
      {form: 'verse', record: {r: 'Gen.2.1', w: [{t: 'Next'}]}},
    ]),
  },
  {
    chapter: 'Ps.51',
    bytes: serializeObject([
      {form: 'verse', record: {r: 'Ps.51.1', w: [{t: 'Title'}]}},
    ]),
  },
];

function manifest(
  no: number,
  kind: SourceManifest['kind'],
  scheme = 'nrsva',
): SourceManifest {
  const common = {
    format: 1 as const,
    id: 'test-' + no,
    no,
    rights: {license: 'Test', attribution: 'Fixture', admission: 'private'},
    cite: {c: 'Synthetic', w: {A: 'Alpha', B: 'Beta'}},
    schemes: [scheme],
    spec: preparationSpec('test-' + no, 'a'.repeat(40)),
    inputs: [],
    basis: [],
    valuable: false as const,
    valuable_reason: null,
    acceptance: {result: 'passed' as const, date, by: 'fixture'},
    indexed: null,
    removed: null,
  };
  return kind === 'text'
    ? {...common, kind, identity: {name: 'Synthetic', scheme}}
    : {...common, kind, identity: {name: 'Synthetic'}, refscheme: scheme};
}
const text = {...manifest(2, 'text', 'test-map'), division: division.id};
const aid = manifest(3, 'support');
const relation = {...manifest(4, 'relation'), schemes: ['nrsva', 'test-map']};

function emptyRows(): IndexRows {
  return {passage: [], search: [], entry: [], passage_ref: []};
}
function textBuild(d: Division, schemeMaps: SchemeMaps): CheckedBuild {
  return {
    rows: {
      ...emptyRows(),
      passage: buildPassageRows({
        sourceNo: text.no,
        parts,
        map: schemeMaps.get('test-map')!,
        list,
        units: d.units,
      }),
      search: buildSearchRows(text.no, parts),
    },
    units: buildUnitRows(d.id, d.scheme, d.units, schemeMaps, list),
    maps: schemeMaps,
  };
}

const articleBytes = serializeObject(
  Array.from({length: 205}, (_, i) => ({
    form: 'article' as Form,
    record: {
      id: 'strong:H' + (i + 1),
      k: ['subj: Topic ', 'lemma:אֱלֹהִֽים'],
      p: [{s: 'Fixture', n: i < 200 ? 'Gen.1.1' : 'Gen.1.2'}],
      b: 'Synthetic ' + i,
    },
  })),
);
const relationBytes = serializeObject([
  {
    form: 'relation',
    record: {
      id: 'r-1',
      a: {s: 'Fixture', n: 'Gen.2.1'},
      b: {s: 'Fixture', n: 'test-map:Gen.1.5'},
      t: 'parallel',
    },
  },
]);
function aidBuild(
  source: SourceManifest,
  schemeMaps: SchemeMaps,
): CheckedBuild {
  if (source.kind === 'text') throw new Error('Expected aid or relation');
  return {
    rows: {
      ...emptyRows(),
      ...buildAidRows(
        source,
        [
          {
            part: 'p0001',
            bytes: source.kind === 'relation' ? relationBytes : articleBytes,
          },
        ],
        schemeMaps,
        list,
      ),
    },
    maps: schemeMaps,
  };
}

class LocalData implements IndexDatabase {
  db = new DatabaseSync(':memory:');
  writes = 0;
  reads = 0;
  failAfter?: (sql: string) => boolean;
  fail?: (sql: string) => boolean;
  constructor(kind: 'text' | 'saids', latest = true) {
    this.migrate(kind, `0001_${kind}_schema.sql`);
    this.migrate(kind, '0002_note_namespace.sql');
    this.migrate(kind, '0003_entry_key_export.sql');
    if (latest)
      this.migrate(
        kind,
        kind === 'text' ? '0004_minimal_search.sql' : '0004_minimal_entry.sql',
      );
  }
  migrate(kind: 'text' | 'saids', name: string) {
    this.db.exec(
      readFileSync(
        new URL(`../../../migrations/${kind}/${name}`, import.meta.url),
        'utf8',
      ),
    );
  }
  query(sql: string, params: readonly SqlValue[] = []) {
    return this.db.prepare(sql).all(...params) as Record<string, SqlValue>[];
  }
  async read(sql: string, params: readonly SqlValue[]) {
    const rows = this.query(sql, params);
    this.reads += rows.length;
    return rows;
  }
  async write(sql: string, params: readonly SqlValue[]) {
    if (this.fail?.(sql)) throw new Error('Injected interruption');
    this.writes += Number(this.db.prepare(sql).run(...params).changes);
    if (this.failAfter?.(sql)) throw new Error('Uncertain write outcome');
  }
  close() {
    this.db.close();
  }
}
class Fixture implements DivisionStores {
  text = new LocalData('text');
  saids = new LocalData('saids');
  manifests = new Map<number, SourceManifest>();
  division?: Division;
  map?: readonly MapLine[];
  sections = new Map<string, Uint8Array>();
  async writeManifest(m: SourceManifest) {
    this.manifests.set(m.no, m);
  }
  async writeDivision(d: Division) {
    this.division = d;
  }
  async writeMap(_scheme: string, lines: readonly MapLine[]) {
    this.map = lines;
  }
  async writeSections(sections: ReturnType<typeof schemeSections>) {
    for (const {key, bytes} of sections) this.sections.set(key, bytes);
  }
  close() {
    this.text.close();
    this.saids.close();
  }
}
const sources = (db: LocalData) =>
  db.query(LOOKUPS.L1, [null]).map(row => row.source_no);
const json = (v: SqlValue) => JSON.parse(String(v));

test('clean split stores, catalogue-first primary-key lookup plans', () => {
  const store = new Fixture();
  try {
    for (const db of [store.text, store.saids]) {
      const tables = db
        .query('PRAGMA table_list')
        .filter(row => !String(row.name).startsWith('sqlite_'));
      assert.ok(
        tables.every(
          t => t.strict === 1 && t.wr === (t.name === 'source' ? 0 : 1),
        ),
      );
      const expected =
        db === store.text
          ? ['literary_unit', 'passage', 'search', 'source']
          : ['entry', 'passage_ref', 'source'];
      assert.deepEqual(tables.map(t => t.name).sort(), expected);
    }
    const planCases: [LocalData, string, SqlValue[]][] = [
      [store.text, LOOKUPS.L2, [null, '["Gen.1"]']],
      [store.text, LOOKUPS.L3, [null, '["Gen.1"]', 'test-map']],
      [store.text, LOOKUPS.L4, ['["test-div:Gen.1.1"]']],
      [store.saids, LOOKUPS.L5, [null, '["subj:topic"]', 0]],
      [store.saids, LOOKUPS.L6, [null, 'Gen.1']],
      [store.saids, LOOKUPS.L6p, [null, 'Gen.1', '[1]', 'test-3']],
      [store.text, LOOKUPS.L7, [null, 'l:strong:G1', 0]],
      [store.text, LOOKUPS.L7k, [null, '["l:strong:G1"]', 0]],
    ];
    for (const [db, sql, params] of planCases) {
      const details = db
        .query('EXPLAIN QUERY PLAN ' + sql, params)
        .map(row => String(row.detail));
      assert.ok(
        details.some(d => d.includes('USING PRIMARY KEY')),
        details.join('\n'),
      );
      assert.ok(!details.some(d => d.startsWith('SCAN t')), details.join('\n'));
    }
  } finally {
    store.close();
  }
});

test('producer rows and reader addresses, positions and ordering from final bytes', async () => {
  const store = new Fixture();
  try {
    await loadDivision(store, division, maps, list);
    const indexed = await indexSource(store, text, date, async () =>
      textBuild(division, maps),
    );
    assert.deepEqual(sources(store.text), [2]);
    assert.equal(indexed.indexed, date);
    const [reader] = store.text.query(LOOKUPS.L2, [null, '["Gen.1"]']);
    assert.equal(reader.passage_kind, 'r');
    assert.equal(reader.scheme, 'test-map');
    const readerValue = json(reader.v);
    assert.deepEqual(
      readerValue.v.map((v: unknown[]) => v[0]),
      ['1', '2', '3', '4'],
    );
    assert.deepEqual(readerValue.v[3][2], [['Gen.1.4', null]]);
    assert.deepEqual(readerValue.v[2][1][0].slice(-2), [0, 1]);
    const [native] = store.text.query(LOOKUPS.L3, [
      null,
      '["Gen.1"]',
      'test-map',
    ]);
    assert.equal(native.passage_kind, 'n');
    const nv = json(native.v);
    assert.deepEqual(nv.v[0][4], [['Gen.1.2']]);
    assert.deepEqual(nv.v[3][4], []);
    verifyAddress(parts[0].bytes, [nv.v[0][1], nv.v[0][2]], 'verse', 'Gen.1.1');
    assert.deepEqual(
      nv.h[0].slice(2),
      addressFor(parts[0].bytes, 'heading', 'Gen.1.1'),
    );
    const [next] = store.text.query(LOOKUPS.L2, [null, '["Gen.2"]']);
    assert.equal(next.passage_kind, 'b');
    assert.equal(json(next.v).h[0][0], 'Gen.1');
    const [ps] = store.text.query(LOOKUPS.L2, [null, '["Ps.51"]']);
    assert.equal(json(ps.v).v[0][0], '0');
    const [unit] = store.text.query(LOOKUPS.L4, [JSON.stringify([nv.u[0][0]])]);
    assert.deepEqual(json(unit.links)[0].refs, ['Gen.2.1']);
    assert.equal(json(unit.sub)[0].r.length, 2);

    const [hits] = store.text.query(LOOKUPS.L7, [null, 'l:strong:G1', 0]);
    assert.equal(hits.np, 2);
    assert.ok(!('c' in hits) && !('cw' in hits));
    assert.deepEqual(
      store.text.query(LOOKUPS.L7k, [
        null,
        '["l:strong:G1","l:strong:G9"]',
        0,
      ]),
      store.text.query(LOOKUPS.L7, [null, 'l:strong:G1', 0]),
      'several keys at once give the rows of each',
    );
    const [page2] = store.text.query(LOOKUPS.L7, [null, 'l:strong:G1', 1]);
    const positions = [hits, page2].flatMap(row =>
      json(row.p).flatMap(([, positions]: [string, unknown[]]) => positions),
    );
    assert.deepEqual(positions.slice(0, 3), [
      ['1', 0],
      ['1', 0, 0],
      ['2', 0],
    ]);
    assert.equal(positions.length, 1002);
    assert.equal(json(page2.p)[0][1].length, 2);
    assert.equal(
      store.text.query(LOOKUPS.L7, [null, 'l:strong:G9', 0]).length,
      0,
    );
    const [forms] = store.text.query(LOOKUPS.L7, [null, 'f:λογοσ', 0]);
    assert.equal(forms.np, 2);
    const [hebrew] = store.text.query(LOOKUPS.L7, [null, 'l:lemma:אלהים', 0]);
    assert.equal(json(hebrew.p)[0][1].length, 1);

    await verifyAidRetrieval(store);
  } finally {
    store.close();
  }
});

async function verifyAidRetrieval(store: Fixture): Promise<void> {
  await indexSource(store, aid, date, async () => aidBuild(aid, maps));
  await indexSource(store, relation, date, async () =>
    aidBuild(relation, maps),
  );
  const [entry] = store.saids.query(LOOKUPS.L5, [null, '["subj:topic"]', 0]);
  assert.ok(!('c' in entry));
  assert.equal(entry.np, 5);
  assert.equal(json(entry.v).length, 50);
  const [part, offset, length] = json(entry.v)[0];
  assert.equal(articleKey(aid.id, part), 'art/test-3/p0001.ndjson');
  verifyAddress(articleBytes, [offset, length], 'record', 'strong:H1');
  const last = store.saids.query(LOOKUPS.L5, [
    '["test-3"]',
    '["lemma:אלהים"]',
    4,
  ]);
  assert.equal(last[0].np, 5);
  assert.equal(json(last[0].v).length, 5);
  const [refs] = store.saids.query(LOOKUPS.L6, [null, 'Gen.1']);
  assert.deepEqual(overlappingPages(json(refs.dir), '2', '2'), [1]);
  const [later] = store.saids.query(LOOKUPS.L6p, [
    null,
    'Gen.1',
    '[1]',
    aid.id,
  ]);
  assert.equal(json(later.v).length, 5);
  assert.deepEqual(
    store.saids.query(LOOKUPS.L6, [null, 'Gen.2']).map(r => r.id),
    [relation.id],
  );
  const [rel] = store.saids.query(LOOKUPS.L6, [null, 'test-map:Gen.1']);
  verifyAddress(relationBytes, json(rel.v)[0].slice(3), 'record', 'r-1');
  assert.deepEqual(
    referenceIntervals(['Gen.1.1', 'Gen.1.5'], 'test-map', maps, list),
    [
      ['Gen.1', '1', '4'],
      ['test-map:Gen.1', '5', '5'],
    ],
  );
  assert.ok(
    !('admission' in json(store.text.query(LOOKUPS.L1, [null])[0].rights)),
  );
  assert.equal(store.sections.size, BOOKS.length);
  assert.deepEqual(
    referenceIntervals(['Gen.1.2', 'Gen.1.3'], 'test-map', maps, list),
    [
      ['Gen.1', '1', '1'],
      ['Gen.1', '3', '4'],
    ],
  );
}

test('a fragment override must cover every held map fragment in source tokenization', () => {
  const options = {
    sourceNo: 2,
    parts,
    map: nativeMap,
    list,
    mapTokenization: 'map',
    tokenization: 'source',
  };
  assert.throws(() => buildPassageRows(options), /override/);
  const passage = buildPassageRows({
    ...options,
    spans: [
      {n: 'Gen.1.3', i: 1, r: 'Gen.1.3', nw: [0, 1], tok: 'source'},
      {n: 'Gen.1.3', i: 2, r: 'Gen.1.4', nw: [1, 2], tok: 'source'},
    ],
  });
  assert.equal(passage.filter(row => row.ch === 'Gen.1').length, 2);
});

test('a passed legacy manifest is withdrawn without building or refreshing index rows', async () => {
  const store = new Fixture();
  try {
    await indexSource(store, aid, date, async () => aidBuild(aid, maps));
    const legacy = {
      ...aid,
      spec: `preparation/sources/${aid.id}@${'a'.repeat(40)}`,
    };
    assert.equal(await refreshCatalogue(store, legacy, date), false);
    await indexSource(store, legacy, date, async () =>
      assert.fail('legacy evidence was read'),
    );
    assert.deepEqual(sources(store.saids), []);
  } finally {
    store.close();
  }
});

test('withdrawal, checked publication, repeat and metadata-only refresh', async () => {
  const store = new Fixture();
  try {
    await assert.rejects(
      indexSource(store, text, date, async () => textBuild(division, maps)),
      /Division rows/,
    );
    await loadDivision(store, division, maps, list);
    store.text.fail = sql => sql.startsWith('INSERT INTO search');
    await assert.rejects(
      indexSource(store, text, date, async () => textBuild(division, maps)),
      /interruption/,
    );
    assert.deepEqual(sources(store.text), []);
    assert.equal(store.text.query(LOOKUPS.L2, [null, '["Gen.1"]']).length, 0);
    store.text.fail = undefined;
    const indexed = await indexSource(store, text, date, async () =>
      textBuild(division, maps),
    );
    const writes = store.text.writes;
    await indexSource(store, indexed, date, async () =>
      textBuild(division, maps),
    );
    assert.equal(store.text.writes, writes);
    assert.equal(
      await refreshCatalogue(store, {...indexed, cite: {c: 'Updated'}}, date),
      true,
    );
    assert.equal(store.text.writes, writes + 1);
    const absent = await withdraw(store, indexed, true);
    assert.equal(absent.acceptance, null);
    assert.deepEqual(sources(store.text), []);
    await indexSource(store, absent, date, async () => {
      throw new Error('Unchecked build must not run');
    });
    assert.deepEqual(sources(store.text), []);
    assert.equal(
      store.text.query(LOOKUPS.L7, [null, 'l:strong:G1', 0]).length,
      0,
    );
    await removeSourceRows(store, {...absent, removed: {date}});
    assert.equal(store.text.query('SELECT source_no FROM passage').length, 0);
    assert.equal(
      store.text.query('SELECT unit FROM literary_unit').length,
      division.units.length,
    );
  } finally {
    store.close();
  }
});

function budgetBuild(corrected: boolean): CheckedBuild {
  if (aid.kind === 'text') throw new Error('Expected aid source');
  const bytes = serializeObject(
    Array.from({length: 3000}, (_, i) => ({
      form: 'article' as Form,
      record: {
        id: 'strong:H' + (i + 1),
        k: [`subj:${corrected && i === 2999 ? 'amend' : 'entry'}-${i}`],
        p: [{s: 'Fixture', n: 'Gen.1.1'}],
        b:
          corrected && i === 2999
            ? 'Corrected final article'
            : 'Synthetic article',
      },
    })),
  );
  return {
    rows: {
      ...emptyRows(),
      ...buildAidRows(aid, [{part: 'p0001', bytes}], maps, list),
    },
    maps,
  };
}

function assertAidRows(db: LocalData, expected: IndexRows): void {
  assert.deepEqual(
    db.query('SELECT * FROM entry ORDER BY k,pg').map(row => ({...row})),
    expected.entry,
  );
  assert.deepEqual(
    db.query('SELECT * FROM passage_ref ORDER BY ch,pg').map(row => ({...row})),
    expected.passage_ref,
  );
}

test('a one-article correction reads each index row once and an uncertain write replays safely', async () => {
  const store = new Fixture();
  try {
    const original = budgetBuild(false);
    const corrected = budgetBuild(true);
    const expected =
      original.rows.entry.length + original.rows.passage_ref.length + 1;
    assert.equal(expected, 6016);
    let indexed = await indexSource(store, aid, date, async () => original);
    store.saids.reads = 0;
    await indexSource(store, indexed, date, async () => original);
    assert.equal(store.saids.reads, expected);
    store.saids.reads = 0;
    indexed = await indexSource(store, indexed, date, async () => corrected);
    assert.equal(store.saids.reads, expected);
    assert.deepEqual(sources(store.saids), [aid.no]);
    assert.equal(
      store.saids.query(LOOKUPS.L5, [null, '["subj:entry-2999"]', 0]).length,
      0,
    );
    assert.equal(
      store.saids.query(LOOKUPS.L5, [null, '["subj:amend-2999"]', 0]).length,
      1,
    );

    assertAidRows(store.saids, corrected.rows);

    // Revert the correction, losing the acknowledgement of a committed upsert.
    store.saids.failAfter = sql => sql.startsWith('INSERT INTO entry');
    store.saids.reads = 0;
    await assert.rejects(
      indexSource(store, indexed, date, async () => original),
      /Uncertain write/,
    );
    assert.equal(store.saids.reads, expected);
    assert.deepEqual(sources(store.saids), []);
    const durable = store.manifests.get(aid.no)!;
    assert.equal(durable.indexed, null);
    assert.equal(
      store.saids.query(LOOKUPS.L5, [null, '["subj:entry-2999"]', 0]).length,
      0,
    );

    const retryBudget =
      store.saids.query('SELECT k FROM entry').length +
      store.saids.query('SELECT ch FROM passage_ref').length;
    assert.equal(retryBudget, 6016);
    store.saids.failAfter = undefined;
    store.saids.reads = 0;
    await indexSource(store, durable, date, async () => original);
    assert.equal(store.saids.reads, retryBudget);
    assert.deepEqual(sources(store.saids), [aid.no]);
    assert.equal(store.manifests.get(aid.no)?.indexed, date);
    assertAidRows(store.saids, original.rows);
  } finally {
    store.close();
  }
});

test('division and scheme change replays restore units before any affected publication', async () => {
  const store = new Fixture();
  try {
    store.division = division;
    await loadDivision(store, division, maps, list);
    const first = await indexSource(store, text, date, async () =>
      textBuild(division, maps),
    );
    const rel = await indexSource(store, relation, date, async () =>
      aidBuild(relation, maps),
    );
    const unaffected = await indexSource(store, aid, date, async () =>
      aidBuild(aid, maps),
    );
    const meta = {
      ...division,
      units: division.units.map(u => ({...u, name: u.name + ' updated'})),
    };
    const writes = store.text.writes;
    await changeDivision(
      store,
      division,
      meta,
      [first, rel, unaffected],
      maps,
      list,
    );
    assert.deepEqual(sources(store.text), [2]);
    assert.equal(store.text.writes, writes + 2);
    const changed: Division = {
      ...meta,
      units: [
        {...meta.units[0], r: [['Gen.1.1', 'Gen.1.3']], sub: undefined},
        {...meta.units[1], u: 'test-div:Gen.1.4', r: [['Gen.1.4', 'Gen.2.1']]},
      ],
    };
    changed.units[0].links = [{u: 'test-div:Gen.1.4', name: 'Next', by: 'T'}];
    store.text.fail = sql => sql.startsWith('INSERT INTO literary_unit');
    await assert.rejects(
      changeDivision(
        store,
        meta,
        changed,
        [first, rel, unaffected],
        maps,
        list,
      ),
      /interruption/,
    );
    assert.equal(store.division, changed);
    assert.deepEqual(sources(store.text), []);
    await assert.rejects(
      indexSource(store, first, date, async () => textBuild(changed, maps)),
      /Division rows/,
    );
    store.text.fail = undefined;
    const affected = await changeDivision(
      store,
      store.division,
      changed,
      [first, rel, unaffected],
      maps,
      list,
    );
    assert.deepEqual(
      affected.map(m => m.id),
      [first.id],
    );
    const afterDivision = await indexSource(
      store,
      affected[0],
      date,
      async () => textBuild(changed, maps),
    );
    assert.deepEqual(sources(store.text), [2]);
    await verifySchemeReplay(store, changed, afterDivision, rel, unaffected);
  } finally {
    store.close();
  }
});

async function verifySchemeReplay(
  store: Fixture,
  changed: Division,
  afterDivision: SourceManifest,
  rel: SourceManifest,
  unaffected: SourceManifest,
): Promise<void> {
  const corrected = nativeMap.map(line =>
    line.n === 'Gen.1.5' ? {...line, r: 'Gen.1.4'} : line,
  );
  const newMaps: SchemeMaps = new Map([['test-map', corrected]]);
  store.text.fail = sql => sql.startsWith('INSERT INTO literary_unit');
  await assert.rejects(
    changeScheme(
      store,
      'test-map',
      nativeMap,
      corrected,
      [afterDivision, rel, unaffected],
      [changed],
      maps,
      list,
    ),
    /interruption/,
  );
  assert.deepEqual(sources(store.text), []);
  assert.deepEqual(sources(store.saids), [3]);
  store.text.fail = undefined;
  const retry = await changeScheme(
    store,
    'test-map',
    store.map,
    corrected,
    [afterDivision, rel, unaffected],
    [changed],
    newMaps,
    list,
  );
  assert.deepEqual(
    retry.map(m => m.id),
    [text.id, relation.id],
  );
  await indexSource(store, retry[0], date, async () =>
    textBuild(changed, newMaps),
  );
  await indexSource(store, retry[1], date, async () =>
    aidBuild(relation, newMaps),
  );
  assert.deepEqual(sources(store.saids), [3, 4]);
  assert.equal(
    store.saids.query(LOOKUPS.L6, [null, 'test-map:Gen.1']).length,
    0,
  );
  assert.ok(
    store.saids
      .query(LOOKUPS.L6, [null, 'Gen.1'])
      .some(r => r.id === relation.id),
  );
  assert.deepEqual(
    store.sections.get('schemes/test-map/Gen.ndjson'),
    schemeSections(['test-map'], newMaps).find(
      s => s.key === 'schemes/test-map/Gen.ndjson',
    )!.bytes,
  );
  await verifyRestore(changed, afterDivision, newMaps);
}

async function verifyRestore(
  changed: Division,
  afterDivision: SourceManifest,
  newMaps: SchemeMaps,
): Promise<void> {
  // A clean restore has no catalogue or unit rows, regardless of restored indexed state.
  const restore = new Fixture();
  try {
    assert.deepEqual(sources(restore.text), []);
    await assert.rejects(
      indexSource(restore, afterDivision, date, async () =>
        textBuild(changed, newMaps),
      ),
      /Division rows/,
    );
    const unchecked = await withdraw(restore, afterDivision, true);
    await loadDivision(restore, changed, newMaps, list);
    await indexSource(restore, unchecked, date, async () =>
      textBuild(changed, newMaps),
    );
    assert.deepEqual(sources(restore.text), []);
    // The fixture check establishes current acceptance before indexing.
    await indexSource(
      restore,
      {...unchecked, acceptance: text.acceptance},
      date,
      async () => textBuild(changed, newMaps),
    );
    assert.deepEqual(sources(restore.text), [2]);
  } finally {
    restore.close();
  }
}

test('clean rebuild migrations withdraw and empty generated tables on interrupted and repeated application', () => {
  const text = new LocalData('text', false);
  const saids = new LocalData('saids', false);
  try {
    const source = (db: LocalData, no: number, id: string, kind: string) =>
      db.db
        .prepare(
          "INSERT INTO source VALUES (?, ?, ?, NULL, NULL, '{}', '{}', '{}', '2026-01-01')",
        )
        .run(no, id, kind);
    source(text, 1, 'tahot', 'text');
    source(text, 2, 'tagnt', 'text');
    source(text, 3, 'other-search', 'text');
    source(text, 4, 'passage-only', 'text');
    source(saids, 5, 'aid-entry', 'aid');
    source(saids, 6, 'unrelated-relations', 'relation');
    text.db.exec(`
      INSERT INTO search VALUES (1,'f:a',0,1,1,NULL,'[]'), (3,'f:b',0,1,1,NULL,'[]');
      INSERT INTO passage VALUES (1,'Gen.1','n','{}'), (4,'Gen.1','b','{}');
      INSERT INTO literary_unit VALUES ('unit','Unit','[]',NULL,NULL,'test');
    `);
    saids.db.exec(`
      INSERT INTO entry VALUES (5,'subj:a',0,1,1,'[]');
      INSERT INTO passage_ref VALUES (5,'Gen.1',0,1,NULL,'[]'), (6,'Gen.1',0,1,NULL,'[]');
    `);
    const units = text.query('SELECT * FROM literary_unit');
    for (const [data, kind, table, file] of [
      [text, 'text', 'search', '0004_minimal_search.sql'],
      [saids, 'saids', 'entry', '0004_minimal_entry.sql'],
    ] as const) {
      const sql = readFileSync(
        new URL(`../../../migrations/${kind}/${file}`, import.meta.url),
        'utf8',
      );
      // Stop after DROP and restart from the first statement.
      data.db.exec(sql.slice(0, sql.indexOf('CREATE TABLE')));
      assert.deepEqual(sources(data), []);
      assert.throws(
        () => data.query(`SELECT * FROM ${table}`),
        /no such table/,
      );
      data.migrate(kind, file);
      data.migrate(kind, file);
    }
    assert.deepEqual(sources(text), []);
    assert.deepEqual(sources(saids), []);
    assert.deepEqual(
      text.query('PRAGMA table_info(search)').map(c => c.name),
      ['source_no', 'k', 'pg', 'np', 'p'],
    );
    assert.deepEqual(
      saids.query('PRAGMA table_info(entry)').map(c => c.name),
      ['source_no', 'k', 'pg', 'np', 'v'],
    );
    assert.deepEqual(text.query('SELECT * FROM search'), []);
    assert.deepEqual(saids.query('SELECT * FROM entry'), []);
    assert.deepEqual(text.query('SELECT * FROM passage'), []);
    assert.deepEqual(saids.query('SELECT * FROM passage_ref'), []);
    assert.deepEqual(text.query('SELECT * FROM literary_unit'), units);
  } finally {
    text.db.close();
    saids.db.close();
  }
});

test('a lemma that lists several forms is indexed under each form', () => {
  const verse = serializeObject([
    {
      form: 'verse' as Form,
      record: {r: 'Gen.1.1', w: [{t: 'w', lem: 'Δαυείδ, Δαυίδ'}]},
    },
  ]);
  assert.deepEqual(
    buildSearchRows(1, [{chapter: 'Gen.1', bytes: verse}])
      .map(row => row.k)
      .filter(k => k.startsWith('l:lemma:')),
    ['l:lemma:δαυειδ', 'l:lemma:δαυιδ'],
  );
});

test('a proposed reading is searched in place of the supplied one', () => {
  const note = (f: string, x: unknown, at?: number) => ({
    t: 'cor',
    b: 'n',
    ...(at === undefined ? {} : {at}),
    f,
    x,
  });
  assert.deepEqual(
    correctedWord({n: [note('lem', 'גָּדוֹל', 1)]}, 1, {lem: 'גַּל'}),
    {lem: 'גָּדוֹל'},
  );
  assert.deepEqual(correctedWord({n: [note('lem', 'x', 0)]}, 1, {lem: 'y'}), {
    lem: 'y',
  });
  assert.deepEqual(
    correctedKeys({
      id: 'strong:H0623G',
      k: ['strong:H0623G', 'subj:asaph'],
      n: [note('id', 'strong:H0623H')],
    }),
    ['strong:H0623H', 'strong:H0623H', 'subj:asaph'],
  );
});

test('a whole listed lemma is looked up by its first form', () => {
  assert.equal(entryKey('lemma:Δαυείδ, Δαυίδ'), 'lemma:δαυειδ');
});
