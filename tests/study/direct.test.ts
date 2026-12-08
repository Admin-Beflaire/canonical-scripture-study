import assert from 'node:assert/strict';
import {test} from 'node:test';
import {study} from '../../services/study/src/coordinator.ts';
import {
  limitsFor,
  RequestBudget,
} from '../../services/study/src/read/budget.ts';
import {wordBatch} from '../../services/study/src/operators/words.ts';
import {
  exactKeySearch,
  type SearchAdapter,
  type SearchCursor,
} from '../../services/study/src/read/search.ts';
import {ReadSession} from '../../services/study/src/read/session.ts';
import type {Batch, Evidence} from '../../services/study/src/results/batch.ts';
import {directFixture, drain, type MemoryBucket} from './direct-fixture.ts';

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
const unitKeys = (batch: Batch) =>
  of(batch, 'literary_context').map(item => (item.unit as {key: string}).key);

/** Reads that fetch a byte an earlier read of the same object already fetched. */
const refetched = (reads: MemoryBucket['reads']) =>
  reads.filter((a, i) =>
    reads
      .slice(0, i)
      .some(
        b =>
          a.key === b.key &&
          a.offset! < b.offset! + b.length! &&
          b.offset! < a.offset! + a.length!,
      ),
  );

/** Where the stored wording of one native verse lies. */
function stored(
  db: ReturnType<typeof directFixture>['db'],
  scope: string,
  unit: string,
) {
  const row = db.sqlite
    .prepare(
      `SELECT o.object_key AS key, p.byte_start AS offset, p.byte_length AS length
       FROM passage p JOIN object o ON o.id = p.object_id
       WHERE p.scope_id = ? AND p.role = 'word_lines'
         AND json_extract(p.native_ref_json, '$.segments[0].unit_id') = ?`,
    )
    .get(scope, unit);
  return row as {key: string; offset: number; length: number};
}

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
      ['bridge', 'אָב'],
      ['bridge', 'גָד'],
      ['birth', 'גָד'],
    ],
  );
  assert.equal(batch.citations.length, 2);
  assert.deepEqual(refetched(bucket.reads), []);
  // A unit nested in the linked account comes too, though it is linked elsewhere.
  bucket.reads.length = 0;
  const before = await ask({mode: 'passage', references: ['Exod 1:22']});
  assert.deepEqual(unitKeys(before), ['bridge', 'bridge', 'birth']);
  assert.deepEqual(refetched(bucket.reads), []);
});

test('a recorded quotation brings every end an active source holds and states the others', async () => {
  const {ask} = directFixture();
  const batches = await drain(ask, {
    mode: 'passage',
    references: ['2 Sam 11:2'],
  });
  const ends = batches.flatMap(batch => of(batch, 'relationship'));
  assert.deepEqual(
    ends.map(item => [item.participant_role, item.reader_span]),
    [
      ['quoting', '2Sam.11.2-2Sam.11.2'],
      ['quoted', 'Exod.3.1-Exod.3.1'],
    ],
  );
  assert.deepEqual(texts(ends[1]), ['דָן']);
  assert.equal((ends[1].ends as unknown[]).length, 3);
  assert.ok(
    states(batches[0]).includes(
      'missing_evidence units quotes Isa.1.1-Isa.1.1',
    ),
  );
  // A connection is no literary context: the chapter still supplies it.
  assert.ok(states(batches[0]).includes('missing_evidence literary_unit'));
  // Preparation indexes the other endpoint even though the input links only the quoting end.
  const reverse = await drain(ask, {
    mode: 'passage',
    references: ['Exod 3:1'],
  });
  const reverseEnds = reverse.flatMap(batch => of(batch, 'relationship'));
  assert.deepEqual(reverseEnds, ends);
  assert.ok(
    states(reverse[0]).includes(
      'missing_evidence units quotes Isa.1.1-Isa.1.1',
    ),
  );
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
  assert.deepEqual(states(named), ['invalid_request request']);
});

test('source-level discovery returns attributed context beyond passage or package lists', async () => {
  const {ask, db} = directFixture();
  for (const lookup of ['commentary', 'background']) {
    const lead = {
      mode: 'theme' as const,
      search_leads: [{lookup, key: 'covenant'}],
    };
    const pages = await drain(ask, lead);
    const [found] = pages;
    const entries = pages.flatMap(batch => of(batch, lookup));
    assert.equal(entries.length, lookup === 'commentary' ? 9 : 1);
    const [entry] = entries;
    assert.equal(entry.source_revision_id, `${lookup}-revision`);
    assert.match((entry.body as string[]).join(''), /covenant/);
    assert.equal(found.coverage[0].state, 'available');
    const ref = entry.native_reference as Reference & {entry_digest: string};
    assert.ok(
      found.citations.some(
        citation => JSON.stringify(citation) === JSON.stringify(ref),
      ),
    );
    const reopened = await ask({
      ...lead,
      sources: [`${lookup}-revision`],
      search_leads: [{lookup, key: `entry:${ref.segments[0].unit_id}`}],
    });
    assert.deepEqual(of(reopened, lookup)[0].native_reference, ref);
    const absent = await ask({
      ...lead,
      search_leads: [{lookup, key: 'absent'}],
    });
    assert.ok(states(absent).includes(`no_match ${lookup}`));
  }
  db.sqlite.exec(
    "UPDATE source_component SET withdrawn=1 WHERE id='commentary-v1'",
  );
  const withdrawn = await ask({
    mode: 'theme',
    search_leads: [{lookup: 'commentary', key: 'covenant'}],
  });
  assert.deepEqual(withdrawn.evidence, []);
  assert.ok(states(withdrawn).includes('missing_index commentary'));
});

test('a recorded gap ends the search as partial, not as no match', async () => {
  const {ask, db} = directFixture();
  db.sqlite.exec(
    `UPDATE exact_key SET kind='gap', positions=NULL, hit_count=NULL,
       coverage_state='missing', gap_reason='synthetic gap',
       dependency_id='${'b'.repeat(64)}'
     WHERE scope_id='lxx' AND family='word' AND key='φωνη'`,
  );
  const gap = await ask({
    mode: 'word_study',
    search_leads: [{lookup: 'word', key: 'φωνή'}],
  });
  assert.equal(gap.continuation, null);
  assert.deepEqual(states(gap), ['missing_index lxx']);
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
  assert.equal(hits[1].reading, 'base');
  const cited = hits[1].native_reference as Reference & {
    row: number;
    verse_digest: string;
  };
  assert.equal(cited.segments[0].unit_id, '2Sam.11.2');
  const reopened = await ask({
    mode: 'inspect_source',
    sources: [LXX],
    references: ['2Sam 11:2'],
  });
  const [verse] = of(reopened, 'source_text');
  assert.deepEqual(texts(verse), [hits[1].verse]);
  // The same digest and row number: these are the cited bytes and the cited row.
  const [segment] = verse.segments as {verse_digest: string}[];
  assert.equal(segment.verse_digest, cited.verse_digest);
  assert.ok((verse.words as {row: number}[]).some(w => w.row === cited.row));
  const readings = (verse.notes as {readings?: Fields[]}[]).flatMap(
    note => note.readings ?? [],
  );
  // The operative kaige base reading is kept, and marked as no independent support.
  assert.ok(readings.some(r => r.independent_support_with_mt === false));
  assert.ok(readings.some(r => r.evidence_class === 'edition'));
  // Only the base reading carries this analysis, so no other stream supports the lemma.
  const analysed = await ask({
    mode: 'word_study',
    focus: 'occurrences',
    search_leads: [{lookup: 'lemma', key: 'G3056'}],
  });
  const [lemma] = of(analysed, 'search_hit');
  assert.deepEqual(
    Object.values(lemma.witnesses as Record<string, Fields>).map(
      w => w.evidence_class,
    ),
    ['base'],
  );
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
  const cited = one.citations[0] as {
    source_revision_id: string;
    lookup: string;
    key: string;
  };
  const entry = await ask({
    mode: 'word_analysis',
    sources: [cited.source_revision_id],
    search_leads: [{lookup: cited.lookup, key: cited.key}],
  });
  assert.deepEqual(
    of(entry, 'language_aid').map(item => item.entry_id),
    [cited.key],
  );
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

test('a name study gives identity entries and occurrences; a BDB index entry leads to its article', async () => {
  const {ask} = directFixture();
  const study = await ask({
    mode: 'word_study',
    search_leads: [{lookup: 'proper_name', key: 'H1234'}],
  });
  const [name] = of(study, 'language_aid');
  assert.deepEqual([name.lookup, name.work], ['proper_name', 'TIPNR']);
  assert.ok(of(study, 'search_hit').length);
  const index = await ask({
    mode: 'word_analysis',
    search_leads: [{lookup: 'lexicon', key: 'H1'}],
  });
  const [link] = of(index, 'language_aid').flatMap(
    item => (item.linked_entry_keys ?? []) as string[],
  );
  const article = await ask({
    mode: 'word_analysis',
    search_leads: [{lookup: 'lexicon_entry', key: link}],
  });
  assert.deepEqual(
    of(article, 'language_aid').map(item => item.work),
    ['oshb-bdb'],
  );
});

test('changed maps, notes, links and formats take effect at once and withhold only what depends on them', async () => {
  const {ask, db} = directFixture();
  const passage = {mode: 'passage' as const, references: ['Exod 1:1']};
  const subject = {
    mode: 'theme' as const,
    search_leads: [{lookup: 'package', key: 'names'}],
  };
  assert.ok(of(await ask(passage), 'literary_context').length);
  assert.ok(of(await ask(subject), 'package_entry').length);
  const changed = `dependency_id='${'b'.repeat(64)}'`;
  db.sqlite.exec(
    `UPDATE passage SET mapping_basis='changed basis', coverage_state='partial',
       gap_reason='synthetic gap', ${changed}
     WHERE scope_id='tahot' AND reference_key='Exod.1.1' AND role='word_lines';
     DELETE FROM passage WHERE scope_id='units' AND role='unit_link'
       AND reference_key='Exod.1.1';
     UPDATE passage SET object_id=NULL, byte_start=NULL, byte_length=NULL,
       sha256=NULL, coverage_state='missing', gap_reason='synthetic withdrawal',
       ${changed}
     WHERE scope_id='lxx' AND role='notes'`,
  );
  const mapped = await ask(passage);
  const [segment] = of(mapped, 'source_text')[0].segments as Fields[];
  assert.deepEqual(
    [segment.mapping_basis, segment.coverage],
    ['changed basis', 'partial'],
  );
  assert.deepEqual(of(mapped, 'literary_context'), []);
  // The package held the changed row, so its entry is no longer offered.
  assert.deepEqual(of(await ask(subject), 'package_entry'), []);
  const noted = await ask({
    mode: 'inspect_source',
    sources: [LXX],
    references: ['2Sam 11:2'],
  });
  assert.ok(of(noted, 'source_text').length);
  assert.ok(states(noted).includes('missing_evidence notes'));
  db.sqlite.exec(
    "UPDATE scope_generation SET format='future-format/9' WHERE scope_id='tahot'",
  );
  const unread = await ask({...passage, depth: 'focused'});
  assert.deepEqual(unread.evidence, []);
  assert.ok(states(unread).includes('incompatible_index tahot'));
});

test('a failing read keeps what was read and continues at the first unread position', async () => {
  const {ask, db, bucket} = directFixture();
  const search = {
    mode: 'word_study' as const,
    focus: 'occurrences' as const,
    search_leads: [{lookup: 'word', key: 'λόγος'}],
  };
  bucket.failing = stored(db, 'lxx', '2Sam.11.2');
  const partly = await ask(search);
  assert.equal(of(partly, 'search_hit').length, 1);
  assert.ok(partly.limitations.some(l => l.state === 'temporary_failure'));
  bucket.failing = null;
  const rest = await ask({...search, continuation: partly.continuation!});
  assert.deepEqual(
    of(rest, 'search_hit').map(
      hit => (hit.native_reference as Reference).segments[0].unit_id,
    ),
    ['2Sam.11.2'],
  );

  const passage = {
    mode: 'passage' as const,
    references: ['Exod 1:1', 'Exod 2:1'],
    depth: 'focused',
  };
  bucket.failing = stored(db, 'tahot', 'Exo.2.1');
  const first = await ask(passage);
  assert.deepEqual(of(first, 'source_text').map(texts).length, 1);
  assert.ok(first.limitations.some(l => l.state === 'temporary_failure'));
  bucket.failing = null;
  const next = await ask({...passage, continuation: first.continuation!});
  assert.deepEqual(of(next, 'source_text').map(texts), [['גָד']]);
});

test('pending language aids resume at the first unread row, before any new search', async () => {
  const {env, db, bucket} = directFixture();
  const row = (key: string) =>
    db.sqlite
      .prepare(
        `SELECT o.object_key AS key, k.byte_start AS offset, k.byte_length AS length
         FROM exact_key k JOIN object o ON o.id = k.object_id
         WHERE k.scope_id = 'lexicons' AND k.key = ?`,
      )
      .get(key) as {key: string; offset: number; length: number};
  let searches = 0;
  const adapter: SearchAdapter = {
    async search() {
      searches++;
      const hit = {
        source_revision_id: HEB,
        source: 'tahot',
        attribution: {},
        coordinate_version: '',
        native_reference: {},
        reading: 'base' as const,
        row: 0,
        token: 0,
        form: 'x',
        details: {dStrongs: 'H1234 H2148'},
        verse: 'x',
        resume: {scope: 'tahot', language: 'hebrew', ordinal: 0, offset: 0},
      };
      return {hits: [hit], searched: [], limitations: [], next: null};
    },
  };
  const run = (continuation: string | null) =>
    wordBatch(
      new ReadSession(env, new RequestBudget(limitsFor(env))),
      {
        mode: 'word_study',
        depth: 'standard',
        language: 'en',
        lookup: 'lemma',
        key: 'H1234',
        sources: null,
      },
      continuation,
      'guidance',
      [],
      adapter,
    );
  const aids = (batch: Batch) => [
    ...new Set(
      of(batch, 'language_aid').map(item => `${item.lookup} ${item.key}`),
    ),
  ];
  bucket.failing = row('H2148');
  const first = await run(null);
  assert.deepEqual(aids(first), ['lexicon H1234']);
  bucket.failing = null;
  bucket.reads.length = 0;
  const rest = await run(first.continuation);
  assert.deepEqual(aids(rest), ['lexicon H2148', 'proper_name H1234']);
  assert.equal(searches, 1);
  const done = row('H1234');
  assert.ok(
    !bucket.reads.some(r => r.key === done.key && r.offset === done.offset),
  );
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
