/** Bounds, slices and continuation: every item once, in order, within the bounds, and truthful change handling. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BIG, collection, type Collection} from './harness.ts';
import type {Json} from './harness.ts';
import {CURSOR_VERSION} from '../src/config.ts';
import type {Key} from '../src/envelope.ts';

const SMALL = {
  MAX_RESULT_BYTES: 3300,
  MIN_SLICE_BYTES: 400,
  MAX_READ_BYTES: 2500,
  MAX_R2_READS: 3,
  MAX_DIR_PAGES: 1,
  RANGE_GAP: 200,
};

type Places = (body: Json, add: (place: string, value: Json) => void) => void;
/** Where each tool places its items, and the name of each item's place. */
const PLACES: Record<string, Places> = {
  passage: (b, add) => {
    for (const p of b.passages)
      for (const t of p.texts ?? [])
        for (const r of t.records ?? []) add(`${p.ref}|${t.src}|`, r);
  },
  entries: (b, add) => {
    for (const e of b.entries)
      for (const a of e.a ?? []) add(`${e.k}|${e.src}|`, a);
  },
  links: (b, add) => {
    for (const l of b.links) add(`${l.src}|${l.at}|`, l.rec);
  },
  occurrences: (b, add) => {
    for (const h of b.hits)
      for (const [ch, ps] of h.p ?? [])
        for (const p of ps) add(`${h.src}|${ch}|`, p);
  },
};

/** The items of a run of responses in order, slices joined into the item they deliver. */
function items(responses: Json[], tool: string): string[] {
  const out: string[] = [];
  const pending = new Map<string, string>();
  const add = (place: string, value: Json) => {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'slice' in value
    ) {
      const text = (pending.get(place) ?? '') + value.t;
      pending.set(place, text);
      if (value.slice[0] !== value.slice[1]) return;
      pending.delete(place);
      value = JSON.parse(text);
    }
    out.push(place + JSON.stringify(value));
  };
  for (const body of responses) PLACES[tool](body, add);
  return out;
}

const decode = (cursor: string) =>
  JSON.parse(Buffer.from(cursor, 'base64url').toString());
const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const CASES = [
  [
    'passage',
    {
      refs: [
        'Gen.1.1',
        'Gen.31.55-32.1',
        'Mark.12.14-15',
        'John.1.1',
        'John.7.53',
        'heb-mt:Gen.32',
      ],
      detail: 'full',
    },
  ],
  ['passage', {refs: ['Gen.31', 'Mark.12.15'], keys: true}],
  [
    'entries',
    {
      keys: [
        'strong:H0001',
        'lemma:אב',
        'lemma:ἀρχή',
        'subj:dense',
        'subj:big',
      ],
    },
  ],
  ['links', {ref: 'John.3'}],
  ['links', {ref: 'Gen.1.1'}],
  ['occurrences', {key: 'lemma:λογος'}],
] as const;

const c: Collection = await collection();
/** The longest stored record: a continued slice reads its whole record again, beyond the budget. */
const RECORD = Math.max(
  ...[...c.t.evidence.objects.values()].flatMap(bytes =>
    new TextDecoder()
      .decode(bytes)
      .split('\n')
      .map(line => Buffer.byteLength(line) + 1),
  ),
);

test('following next with small bounds yields exactly the items of the unbounded result, within every bound', async () => {
  for (const [tool, args] of CASES) {
    const whole = await c.follow(tool, args);
    c.logs.length = 0;
    const parts = await c.follow(tool, args, SMALL);
    assert.ok(parts.length > whole.length, `${tool} continues`);
    assert.deepEqual(
      items(parts, tool),
      items(whole, tool),
      JSON.stringify(args),
    );
    for (const line of c.logs) {
      assert.ok(
        (line.r2 as number) <= SMALL.MAX_R2_READS + 2,
        JSON.stringify(line),
      );
      assert.ok(
        (line.r2_bytes as number) <= SMALL.MAX_READ_BYTES + RECORD,
        JSON.stringify(line),
      );
    }
  }
  // The dense chapter reads page 0 and only the overlapping further page.
  const verse = await c.follow('links', {
    ref: 'John.3.20',
    sources: ['syn-rel'],
  });
  assert.ok(
    verse
      .flatMap(r => r.links)
      .every(l => l.at[0] <= 'John.3.20' && l.at[1] >= 'John.3.20'),
  );
});

test('a record larger than a response arrives in slices cut at paragraph breaks', async () => {
  const responses = await c.follow('entries', {keys: ['subj:big']});
  const slices = responses.map(r => r.entries[0].a[0]);
  assert.ok(
    slices.length > 1 && slices.every(s => s.slice[1] === slices.length),
  );
  const stored = new TextDecoder()
    .decode(c.t.evidence.objects.get('art/syn-aid/p0001.ndjson'))
    .split('\n')
    .find(line => line.includes('"note:big"'));
  assert.equal(
    slices.map(s => s.t).join(''),
    stored,
    'the slices are the stored line',
  );
  assert.ok(slices.slice(0, -1).every(s => s.t.endsWith('\\n\\n')));
  assert.equal(JSON.parse(stored!).b, BIG);
  assert.equal(
    responses[0].src['syn-aid'].kind,
    'aid',
    'the first slice introduces its source',
  );
  assert.equal(responses[1].src, undefined);
});

/** One value delivered whole or in slices at the same place across responses, as the host joins it. */
function joined(responses: Json[], at: (body: Json) => Json): Json {
  const values = responses.map(at).filter(v => v !== undefined);
  if (values.length === 1 && !values[0]?.slice) return values[0];
  assert.deepEqual(
    values.map(v => v.slice),
    values.map((_, i) => [i + 1, values.length]),
  );
  return JSON.parse(values.map(v => v.t).join(''));
}

test('what an item introduces is bounded with it: citations, unit entries and position headers arrive in slices', async () => {
  const LARGE = {MAX_RESULT_BYTES: 500_000};
  // A unit entry larger than a response, at the default bounds.
  const unit = 'heb-mt-1:Gen.4.1';
  const whole = await c.follow('passage', {refs: ['Gen.4.8']}, LARGE);
  const parts = await c.follow('passage', {refs: ['Gen.4.8']});
  assert.ok(parts.length > 1);
  assert.deepEqual(
    joined(parts, b => b.units?.[unit]),
    whole[0].units[unit],
  );
  assert.deepEqual(items(parts, 'passage'), items(whole, 'passage'));
  // A citation larger than the space a small response leaves.
  const args = {refs: ['Mark.12.15'], context: 'none'};
  const cited = await c.follow('passage', args, LARGE);
  const small = await c.follow('passage', args, {
    MAX_RESULT_BYTES: 1160,
    MIN_SLICE_BYTES: 200,
  });
  assert.ok(small.some(b => b.src?.tagnt?.slice));
  assert.deepEqual(
    joined(small, b => b.src?.tagnt),
    cited[0].src.tagnt,
  );
  assert.deepEqual(items(small, 'passage'), items(cited, 'passage'));
  // Position pages resume even when their source citation needs slices.
  const key = {key: 'lemma:λογος'};
  const positions = (run: Json[]) =>
    run.flatMap(body =>
      body.hits.flatMap((hit: Json) =>
        (hit.p ?? []).flatMap(([chapter, list]: Json) =>
          list.map((p: Json) => [hit.src, chapter, ...p]),
        ),
      ),
    );
  const full = positions(await c.follow('occurrences', key, LARGE));
  for (const MAX_RESULT_BYTES of [1760, 960]) {
    const run = await c.follow('occurrences', key, {
      MAX_RESULT_BYTES,
      MIN_SLICE_BYTES: 150,
    });
    assert.ok(run.length > 1);
    assert.deepEqual(positions(run), full);
    if (MAX_RESULT_BYTES < 1000) assert.ok(run.some(r => r.src?.tagnt?.slice));
  }
});

test('cursors are checked for form, tool, size and version', async () => {
  const {body} = await c.call(
    'entries',
    {keys: ['subj:dense']},
    {MAX_RESULT_BYTES: 2260},
  );
  const cursor = decode(body.next);
  const code = async (name: 'entries' | 'passage', args: object) =>
    (await c.call(name, args)).body.error?.code;
  assert.equal(
    await code('entries', {cursor: 'not a cursor!'}),
    'invalid_input',
  );
  assert.equal(await code('passage', {cursor: body.next}), 'invalid_input');
  assert.equal(
    await code('entries', {cursor: 'A'.repeat(8193)}),
    'invalid_input',
  );
  assert.equal(
    await code('entries', {cursor: body.next, keys: ['subj:dense']}),
    'invalid_input',
  );
  assert.equal(
    await code('entries', {cursor: encode({...cursor, v: 1})}),
    'changed',
  );
  // A cursor from maximal arguments is accepted.
  const keys = [
    'subj:dense',
    ...Array.from(
      {length: 49},
      (_, i) => `subj:${String(i).padStart(2, '0')}${'x'.repeat(68)}`,
    ),
  ];
  const big = await c.call('entries', {keys});
  assert.ok(big.body.next.length > 5000 && big.body.next.length <= 8192);
  assert.ok(!(await c.call('entries', {cursor: big.body.next})).error);
});

test('a source withdrawn between parts is absent from later parts; every remaining item still arrives', async () => {
  const fresh = await collection();
  const run = async (
    tool: 'passage' | 'links' | 'entries',
    args: object,
    withdraw: () => void,
    gone: string,
    bounds: object = SMALL,
  ) => {
    const whole = await fresh.follow(tool, args);
    const first = await fresh.call(tool, args, bounds);
    withdraw();
    const pointsInto = decode(first.body.next).s !== undefined;
    const rest = await fresh.follow(tool, {cursor: first.body.next}, bounds);
    assert.ok(!JSON.stringify(rest).includes(`"src":"${gone}"`));
    const kept = (list: string[]) =>
      list.filter(
        item => !item.includes(`|${gone}|`) && !item.startsWith(`${gone}|`),
      );
    assert.deepEqual(
      kept(items([first.body, ...rest], tool)),
      kept(items(whole, tool)),
    );
    return pointsInto;
  };
  await run(
    'passage',
    {refs: ['John.1.1', 'Gen.1.1', 'John.7.53', 'Gen.31.55']},
    () => fresh.t.text.db.exec("DELETE FROM source WHERE id = 'tagnt'"),
    'tagnt',
  );
  await run(
    'links',
    {ref: 'John.3'},
    () => fresh.t.saids.db.exec("DELETE FROM source WHERE id = 'syn-rel'"),
    'syn-rel',
  );
  // Withdrawn while the cursor points into a slice of its article.
  const sliceCursor = await run(
    'entries',
    {keys: ['subj:big', 'strong:H0001']},
    () => fresh.t.saids.db.exec("DELETE FROM source WHERE id = 'syn-aid'"),
    'syn-aid',
    {},
  );
  assert.ok(sliceCursor, 'the cursor points into a slice');
  // Changed bytes: a resume point off a record boundary, and an object shorter than its address.
  const {body} = await fresh.call(
    'passage',
    {refs: ['Gen.31.55-32.1'], detail: 'full'},
    SMALL,
  );
  const cursor = decode(body.next);
  cursor.k[3] += 1;
  assert.equal(
    (await fresh.call('passage', {cursor: encode(cursor)}, SMALL)).body.error
      .code,
    'changed',
  );
  const key = 'text/tahot/Gen.1.ndjson';
  fresh.t.evidence.objects.set(
    key,
    fresh.t.evidence.objects.get(key)!.slice(0, 100),
  );
  assert.equal(
    (await fresh.call('passage', {refs: ['Gen.1.1']})).body.error.code,
    'changed',
  );
});

test('sources made available before the cursor change nothing already delivered or still to come', async () => {
  // They fill the rebuilt links window; the continuation resumes at the key without their earlier pages.
  const later = await collection();
  const db = later.t.saids.db;
  const rows = db
    .prepare("SELECT * FROM source WHERE id IN ('uw-tn', 'openbible-xrefs')")
    .all();
  db.exec("DELETE FROM source WHERE id IN ('uw-tn', 'openbible-xrefs')");
  const args = {ref: 'Gen.1.1'};
  const before = await later.follow('links', args);
  let part = (await later.call('links', args, SMALL)).body;
  const seen = [part];
  while (decode(part.next).k[0] !== 50 || seen.length < 2) {
    part = (await later.call('links', {cursor: part.next}, SMALL)).body;
    seen.push(part);
  }
  for (const row of rows) {
    const names = Object.keys(row);
    db.prepare(
      `INSERT INTO source (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    ).run(...(Object.values(row) as (string | number | null)[]));
  }
  const after = await later.follow('links', {cursor: part.next}, SMALL);
  assert.ok(!/"src":"(uw-tn|openbible-xrefs)"/.test(JSON.stringify(after)));
  assert.deepEqual(items([...seen, ...after], 'links'), items(before, 'links'));
});

/** Make catalogue rows available again. */
function restore(db: Collection['t']['text']['db'], rows: Json[]) {
  for (const row of rows) {
    const names = Object.keys(row);
    db.prepare(
      `INSERT INTO source (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    ).run(...(Object.values(row) as (string | number | null)[]));
  }
}

/** A second text in the same scheme and division: a copy of tahot as tahot-b, source 54. */
function twin(coll: Collection) {
  const db = coll.t.text.db;
  const copy = (table: string, where: string, change: (row: Json) => Json) => {
    for (const row of db
      .prepare(`SELECT * FROM ${table} WHERE ${where}`)
      .all()) {
      const next = change({...row});
      const names = Object.keys(next);
      db.prepare(
        `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      ).run(...(Object.values(next) as (string | number | null)[]));
    }
  };
  const no = (
    db.prepare("SELECT source_no FROM source WHERE id = 'tahot'").get() as Json
  ).source_no;
  copy('source', "id = 'tahot'", row => ({
    ...row,
    id: 'tahot-b',
    source_no: 54,
  }));
  copy('passage', `source_no = ${no}`, row => ({...row, source_no: 54}));
  for (const [key, bytes] of [...coll.t.evidence.objects])
    if (key.startsWith('text/tahot/'))
      coll.t.evidence.objects.set(
        key.replace('text/tahot/', 'text/tahot-b/'),
        bytes,
      );
  const rows = db.prepare("SELECT * FROM source WHERE id = 'tahot'").all();
  return {
    withdraw: () => db.exec("DELETE FROM source WHERE id = 'tahot'"),
    restore: () => restore(db, rows),
  };
}

/** Follow until the cursor's key meets `stop`. */
async function until(
  coll: Collection,
  tool: 'passage',
  args: object,
  bounds: object,
  stop: (k: Key, body: Json, sliced: boolean) => boolean,
) {
  let part = (await coll.call(tool, args, bounds)).body;
  const seen = [part];
  for (;;) {
    const {k = [], s} = decode(part.next);
    if (stop(k, part, s !== undefined)) break;
    part = (await coll.call(tool, {cursor: part.next}, bounds)).body;
    seen.push(part);
  }
  return seen;
}

test('another text sharing a unit, withdrawn or made available, never shifts a slice of the surviving text', async () => {
  const bounds = {MAX_RESULT_BYTES: 3300, MIN_SLICE_BYTES: 400};
  const args = {refs: ['Gen.4.8'], detail: 'full'};
  for (const change of ['withdraw', 'restore'] as const) {
    const coll = await collection();
    const t = twin(coll);
    if (change === 'restore') t.withdraw();
    const whole = await coll.follow('passage', args);
    // Stop inside a slice of tahot-b's record.
    const seen = await until(
      coll,
      'passage',
      args,
      bounds,
      (k, body, sliced) =>
        k[1] === 54 &&
        sliced &&
        body.passages.some((p: Json) =>
          p.texts?.some(
            (x: Json) => x.src === 'tahot-b' && x.records?.[0]?.slice,
          ),
        ),
    );
    t[change]();
    const rest = await coll.follow(
      'passage',
      {cursor: seen.at(-1).next},
      bounds,
    );
    const mine = (list: string[]) => list.filter(i => i.includes('|tahot-b|'));
    assert.deepEqual(
      mine(items([...seen, ...rest], 'passage')),
      mine(items(whole, 'passage')),
      change,
    );
    assert.ok(!JSON.stringify(rest).includes('"src":"tahot"'), change);
  }
});

test('a passage window keeps its references when a source added before the cursor adds native labels', async () => {
  const coll = await collection();
  coll.t.evidence.objects.delete('schemes/heb-mt/Gen.ndjson');
  const db = coll.t.text.db;
  const rows = db.prepare("SELECT * FROM source WHERE id = 'tahot'").all();
  db.exec("DELETE FROM source WHERE id = 'tahot'");
  // Without tahot the native chapter adds no labels, so all three references fit four verses.
  const args = {
    refs: ['heb-mt:Gen.32', 'John.1.1', 'Mark.12.14-15'],
    context: 'none',
  };
  // Explicit TAGNT witness memberships increase record size. Keep a whole
  // Mark record in a nonterminal window so the replay assertion stays meaningful.
  const bounds = {MAX_RESULT_BYTES: 3020, MAX_VERSES: 4};
  const before = await coll.follow('passage', args, bounds);
  assert.equal(before.length > 1 && decode(before[0].next).w.length, 2);
  // Stop after a whole record of the third reference, so a replay would repeat it.
  const seen = await until(
    coll,
    'passage',
    args,
    bounds,
    (k, body, sliced) =>
      k[0] === 2 &&
      !sliced &&
      body.passages.some(
        (p: Json) =>
          p.ref === 'Mark.12.14-15' &&
          p.texts?.some((x: Json) => x.records?.some((r: Json) => !r.slice)),
      ),
  );
  restore(db, rows);
  // tahot now holds labels of heb-mt:Gen.32, beyond the bound, before the cursor's reference.
  const after = await coll.follow(
    'passage',
    {cursor: seen.at(-1).next},
    bounds,
  );
  assert.ok(!JSON.stringify(after).includes('"src":"tahot"'));
  assert.deepEqual(
    items([...seen, ...after], 'passage'),
    items(before, 'passage'),
  );
});

test('a begun window is still planned within the per-call bounds, from an edited cursor too', async () => {
  // Ps 119 (176 verses) and Num 7 (89) each fit, but not together.
  const args = {refs: ['Ps.119', 'Num.7']};
  const forged = encode({
    v: CURSOR_VERSION,
    t: 'passage',
    a: args,
    w: [0, 2],
    k: [0, 0, '', 0],
  });
  const first = (await c.call('passage', {cursor: forged})).body;
  assert.deepEqual(
    first.passages.map((p: Json) => p.ref),
    [],
  );
  assert.deepEqual(decode(first.next), {...decode(forged), k: [1, 0, '', 0]});
  const second = (await c.call('passage', {cursor: first.next})).body;
  assert.equal(second.next, undefined);
  const windowOnly = encode({
    v: CURSOR_VERSION,
    t: 'passage',
    a: args,
    w: [0, 2],
  });
  assert.equal(
    (await c.call('passage', {cursor: windowOnly})).body.error.code,
    'invalid_input',
  );
});

test('sources made available at or after the cursor are delivered once, within the bounds of each call', async () => {
  const coll = await collection();
  coll.t.evidence.objects.delete('schemes/heb-mt/Gen.ndjson');
  const db = coll.t.text.db;
  const rows = db.prepare("SELECT * FROM source WHERE id = 'tahot'").all();
  db.exec("DELETE FROM source WHERE id = 'tahot'");
  // Without tahot the three references fit four verses; with it the native chapter adds two.
  const args = {
    refs: ['Mark.12.14-15', 'heb-mt:Gen.32', 'John.1.1'],
    context: 'none',
  };
  const verses = {MAX_VERSES: 4};
  // A small response stops after the first record; the rest follows at the default size.
  const seen = await until(
    coll,
    'passage',
    args,
    {...verses, MAX_RESULT_BYTES: 2860},
    (k, _, sliced) => k[0] === 0 && !sliced && (k[3] as number) > 0,
  );
  restore(db, rows);
  const after = await coll.follow(
    'passage',
    {cursor: seen.at(-1).next},
    verses,
  );
  // From the first reference the resumed call would plan five verses: it stops before John.
  assert.deepEqual(decode(after[0].next).k, [2, 0, '', 0]);
  assert.equal(after.length, 2);
  const whole = await coll.follow('passage', args, verses);
  assert.deepEqual(
    items([...seen, ...after], 'passage'),
    items(whole, 'passage'),
  );
  assert.ok(JSON.stringify(after).includes('"src":"tahot"'));
});
