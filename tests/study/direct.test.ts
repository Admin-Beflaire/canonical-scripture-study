import assert from 'node:assert/strict';
import {test} from 'node:test';
import {study} from '../../services/study/src/coordinator.ts';
import {
  limitsFor,
  RequestBudget,
} from '../../services/study/src/read/budget.ts';
import {
  exactKeySearch,
  type SearchCursor,
} from '../../services/study/src/read/search.ts';
import {ReadSession} from '../../services/study/src/read/session.ts';
import type {Batch, Evidence} from '../../services/study/src/results/batch.ts';
import {directFixture, drain} from './direct-fixture.ts';

const HEB = 'stepbible-tahot:aaaaaaaaaaaa';
const LXX = 'lxx-revision';

type Fields = Record<string, unknown>;
type Segment = {role: string; text: string; native_reference: Reference};
type Reference = {segments: {unit_id: string}[]};

const of = (batch: Batch, kind: string) =>
  batch.evidence.filter(item => item.kind === kind);
const texts = (item: Evidence) =>
  ((item.segments ?? item.verses) as {text: string}[]).map(s => s.text);
const states = (batch: Batch) =>
  batch.limitations.map(item => `${item.state} ${item.scope}`);

test('a passage brings its literary units from the active basis, reading enclosed bytes once', async () => {
  const {ask, bucket} = directFixture();
  const batch = await ask({mode: 'passage', references: ['Exod 2:1']});
  const [verse] = of(batch, 'source_text');
  assert.equal(verse.source_revision_id, HEB);
  assert.deepEqual(texts(verse), ['גָד']);
  assert.deepEqual(Object.keys(batch.scope_bases).sort(), [
    'tahot',
    'units',
    'web',
  ]);
  // One unit lies inside another that crosses two shards; each keeps its attribution.
  assert.deepEqual(
    of(batch, 'literary_context').map(item => [
      (item.unit as {key: string}).key,
      ...texts(item),
    ]),
    [
      ['birth', 'גָד'],
      ['bridge', 'אָב'],
      ['bridge', 'גָד'],
    ],
  );
  assert.equal(batch.citations.length, 2);
  const read = bucket.reads.map(r => `${r.key} ${r.offset} ${r.length}`);
  assert.equal(new Set(read).size, read.length, 'no range is fetched twice');
});

test('comparison gives a translation its basis; what no source supplies is stated, never empty', async () => {
  const {ask} = directFixture();
  const compared = await ask({
    mode: 'comparison',
    references: ['Exod 1:1'],
    depth: 'focused',
  });
  assert.deepEqual(
    of(compared, 'source_text').map(item => [item.source, item.textual_basis]),
    [
      ['tahot', undefined],
      ['web', 'Synthetic Hebrew base'],
    ],
  );
  const absent = await ask({mode: 'exegesis', references: ['Gen 1:1']});
  assert.deepEqual(states(absent), [
    'missing_evidence Gen 1:1',
    'missing_evidence commentary and background',
    'missing_evidence literary_unit',
  ]);
  const words = await ask({
    mode: 'word_study',
    search_leads: [{lookup: 'word', key: 'names'}],
  });
  assert.deepEqual(states(words), ['missing_index names']);
  const phrase = await ask({
    mode: 'word_study',
    search_leads: [{lookup: 'phrase', key: 'a b'}],
  });
  assert.deepEqual(states(phrase), ['unsupported_capability phrase']);
  const named = await ask({
    mode: 'word_study',
    search_leads: [{lookup: 'proper_name', key: 'Moses'}],
  });
  assert.deepEqual(states(named), ['unsupported_capability request']);
});

test('one hit per shared amalgam row, witnesses from its shard, reopened at the cited row', async () => {
  const {ask} = directFixture();
  const found = await ask({
    mode: 'word_study',
    focus: 'occurrences',
    search_leads: [{lookup: 'word', key: 'λόγος'}],
  });
  // The first row holds the word in three streams and is still one hit.
  const hits = of(found, 'search_hit');
  assert.equal(hits.length, 2);
  assert.deepEqual(
    Object.values(hits[0].witnesses as Record<string, Fields>).map(
      w => w.evidence_class,
    ),
    ['base', 'edition', 'manuscript'],
  );
  assert.equal(found.citations.length, 2);
  const cited = hits[1].native_reference as Reference;
  assert.equal(cited.segments[0].unit_id, '2Sam.11.2');
  const reopened = await ask({
    mode: 'inspect_source',
    sources: [LXX],
    references: ['2Sam 11:2'],
  });
  const [verse] = of(reopened, 'source_text');
  assert.deepEqual(texts(verse), [hits[1].verse]);
  const readings = (verse.notes as {readings?: Fields[]}[]).flatMap(
    note => note.readings ?? [],
  );
  // The operative kaige base reading is kept, and marked as no independent support.
  assert.ok(readings.some(r => r.independent_support_with_mt === false));
  assert.ok(readings.some(r => r.evidence_class === 'edition'));
});

test('passage and search continue inside a verse and a key without loss or repetition', async () => {
  const {ask, env} = directFixture();
  const request = {
    mode: 'comparison' as const,
    references: ['2 Sam 11'],
    depth: 'focused',
  };
  const batches = await drain(ask, request);
  assert.ok(batches.length > 1);
  const items = batches.flatMap(batch => of(batch, 'source_text'));
  const split = items.filter(item => item.delivery_part);
  const parts = split.map(
    item => item.delivery_part as {from: number; to: number; total: number},
  );
  assert.equal(parts[0].from, 0);
  assert.equal(parts[1].from, parts[0].to);
  assert.equal(parts[1].to, parts[1].total);
  const segments = items.flatMap(item =>
    ((item.segments ?? []) as Segment[]).map(
      s => `${item.reader_reference} ${s.role}`,
    ),
  );
  assert.equal(new Set(segments).size, segments.length);
  assert.ok(segments.includes('2Sam.11.27 numbered_text'));
  const stale = await ask({
    ...request,
    references: ['2 Sam 12'],
    continuation: batches[0].continuation!,
  });
  assert.deepEqual(states(stale), ['invalid_request request']);

  const search = {
    lookup: 'lemma' as const,
    key: 'G3056',
    sources: null,
    limit: 1,
  };
  const rows: number[] = [];
  let after: SearchCursor | null = null;
  do {
    const session = new ReadSession(env, new RequestBudget(limitsFor(env)));
    const page = await exactKeySearch.search(session, {...search, after});
    rows.push(...page.hits.map(hit => hit.row));
    after = page.next;
  } while (after && rows.length < 10);
  assert.deepEqual(rows, [0, 3]);
});

test('shared aid rows give each source its entries, homonyms apart; withdrawal is stated', async () => {
  const {ask, db} = directFixture();
  const lead = {
    mode: 'word_analysis' as const,
    search_leads: [{lookup: 'lexicon', key: 'G1'}],
  };
  const all = await ask(lead);
  assert.deepEqual(
    of(all, 'language_aid').map(item => item.source_revision_id),
    [
      'tbesg-revision',
      'tbesg-revision',
      'tflsj-0-5624-revision',
      'tflsj-0-5624-revision',
    ],
  );
  const one = await ask({...lead, sources: ['tflsj-0-5624-revision']});
  assert.equal(of(one, 'language_aid').length, 2);
  assert.deepEqual(one.limitations, []);
  const grammar = await ask({
    mode: 'word_analysis',
    search_leads: [{lookup: 'grammar_info', key: 'HVqp3ms'}],
  });
  assert.equal(of(grammar, 'language_aid')[0].work, 'TEHMC');
  db.sqlite.exec(
    "UPDATE source_component SET withdrawn=1 WHERE id='lexicons-v3'",
  );
  const withdrawn = await ask(lead);
  assert.deepEqual(withdrawn.evidence, []);
  assert.deepEqual(states(withdrawn), ['missing_index G1']);
});

test('unchanged wording is reused from memory; a changed basis is read again and retried once', async () => {
  const {ask, db, env, statements, bucket} = directFixture();
  const request = {mode: 'passage' as const, references: ['Exod 1:1']};
  const first = await ask(request);
  const full = statements.filter(sql => sql.includes('mapping_basis')).length;
  statements.length = 0;
  const reads = bucket.reads.length;
  assert.deepEqual(await ask(request), first);
  // Wording and notes are read and checked on every request.
  assert.equal(bucket.reads.length, reads * 2);
  assert.ok(statements.length <= full + 8);

  const rebase = (digit: string) =>
    db.sqlite.exec(
      `UPDATE scope_generation SET basis_digest='${digit.repeat(64)}' WHERE scope_id='tahot'`,
    );
  // A promotion that lands just before the closing check of the first attempts.
  const watched = db.prepare;
  let moves = 1;
  let checks = 0;
  let promoted = 0;
  db.prepare = sql => {
    if (/FROM active_scope\s+WHERE scope_id IN/.test(sql) && ++checks <= moves)
      rebase(String(++promoted));
    return watched(sql);
  };
  const retried = (await study(env, request)) as Batch;
  assert.equal(checks, 2, 'one retry');
  assert.notEqual(retried.scope_bases.tahot, first.scope_bases.tahot);
  // The unit ranges were checked against the earlier text: they are not served.
  assert.ok(
    states(retried).includes('missing_evidence tahot opening'),
    states(retried).join(),
  );
  [moves, checks] = [2, 0];
  const unstable = (await study(env, request)) as Batch;
  assert.deepEqual(states(unstable), ['temporary_failure request']);
});

test('damaged bytes are withheld; the statement and a package return sources, never an answer', async () => {
  const {ask, bucket} = directFixture();
  const statement = (await ask({mode: 'conclusion_check'})) as Batch & {
    statement: {name: string};
  };
  assert.equal(statement.statement.name, "God's Character");
  assert.doesNotMatch(JSON.stringify(statement), /approval/);
  const subject = await ask({
    mode: 'theme',
    search_leads: [{lookup: 'package', key: 'names'}],
  });
  const [entry] = of(subject, 'package_entry');
  assert.equal(
    (entry.native_reference as Reference).segments[0].unit_id,
    'Exo.1.1',
  );
  for (const key of bucket.objects.keys()) bucket.corrupt.add(key);
  const damaged = await ask({
    mode: 'passage',
    references: ['Exod 1:1'],
    depth: 'focused',
  });
  assert.deepEqual(damaged.evidence, []);
  assert.ok(damaged.limitations.some(item => item.state === 'corrupt'));
  // A damaged hit is withheld, never reported as no match.
  const search = await ask({
    mode: 'word_study',
    search_leads: [{lookup: 'lemma', key: 'G3056'}],
  });
  assert.ok(search.limitations.some(item => item.state === 'corrupt'));
  assert.ok(!search.limitations.some(item => item.state === 'no_match'));
});

test('the optional aid wording cache is checked on every hit and never required', async () => {
  const stored = new Map<string, ArrayBuffer>();
  let broken = false;
  const cache = {
    async get(key: string) {
      if (broken) throw new Error('synthetic cache failure');
      return stored.get(key) ?? null;
    },
    async put(key: string, value: ArrayBuffer) {
      stored.set(key, value);
    },
  };
  const {ask, bucket} = directFixture({
    VERIFIED_WORD_CACHE: cache,
    AID_KV_CACHE_ENABLED: 'true',
  });
  const lead = {
    mode: 'word_analysis' as const,
    search_leads: [{lookup: 'lexicon', key: 'H1'}],
  };
  const cold = await ask(lead);
  const reads = bucket.reads.length;
  assert.deepEqual(await ask(lead), cold);
  assert.equal(
    bucket.reads.length,
    reads,
    'a checked hit needs no object read',
  );
  for (const value of stored.values()) new Uint8Array(value)[0] ^= 1;
  assert.deepEqual(await ask(lead), cold);
  broken = true;
  assert.deepEqual(await ask(lead), cold);
});
