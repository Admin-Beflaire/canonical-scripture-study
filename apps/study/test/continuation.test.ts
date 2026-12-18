/** Bounds, slices and continuation: every item once, in order, within the bounds, and truthful change handling. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BIG, collection, type Collection} from './harness.ts';
import type {Json} from './harness.ts';

const SMALL = {
  MAX_RESULT_BYTES: 3000,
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
  ['occurrences', {key: 'lemma:λογος', witness: 'A'}],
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

test('what an item introduces is bounded with it: citations, unit entries and count headers arrive in slices', async () => {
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
    MAX_RESULT_BYTES: 900,
    MIN_SLICE_BYTES: 200,
  });
  assert.ok(small.some(b => b.src?.tagnt?.slice));
  assert.deepEqual(
    joined(small, b => b.src?.tagnt),
    cited[0].src.tagnt,
  );
  assert.deepEqual(items(small, 'passage'), items(cited, 'passage'));
  // Counts only continue across responses, with the citation they introduce in slices.
  const key = {key: 'lemma:λογος', counts: true};
  const counts = (await c.follow('occurrences', key, LARGE))[0].hits;
  for (const MAX_RESULT_BYTES of [1500, 700]) {
    const run = await c.follow('occurrences', key, {
      MAX_RESULT_BYTES,
      MIN_SLICE_BYTES: 150,
    });
    assert.ok(run.length > 1);
    const hits: Json[] = [];
    let text = '';
    for (const hit of run.flatMap(b => b.hits))
      if (!hit.slice) hits.push(hit);
      else if (((text += hit.t), hit.slice[0] === hit.slice[1])) {
        hits.push(JSON.parse(text));
        text = '';
      }
    assert.deepEqual(hits, counts);
    if (MAX_RESULT_BYTES < 1000) assert.ok(run.some(r => r.src?.tagnt?.slice));
  }
});

test('cursors are checked for form, tool, size and version', async () => {
  const {body} = await c.call(
    'entries',
    {keys: ['subj:dense']},
    {MAX_RESULT_BYTES: 2000},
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
    await code('entries', {cursor: encode({...cursor, v: 0})}),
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
    const pointsInto = decode(first.body.next).k?.length;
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
  assert.equal(sliceCursor, 6, 'the cursor points into a slice');
  // Changed bytes: a resume point off a record boundary, and an object shorter than its address.
  const {body} = await fresh.call('passage', {refs: ['Gen.31.55-32.1']}, SMALL);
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
