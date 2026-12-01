import test from 'node:test';
import assert from 'node:assert/strict';
import {ReadSession} from '../../services/study/src/read/session.ts';
import {buildPassageFixture, GRK, HEB} from './passage-fixture.ts';
import {study} from '../../services/study/src/coordinator.ts';
import {createHash} from 'node:crypto';
import {QUERIES} from '../../services/study/src/read/queries.ts';
import {passageBatch} from '../../services/study/src/operators/passage.ts';
import {readerOrder} from '../../packages/shared/src/reader-order.ts';
import type {BudgetUsage} from '../../services/study/src/read/budget.ts';

async function mappedPassage(
  env: ReturnType<typeof buildPassageFixture>['env'],
  reference: string,
) {
  return (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: [reference],
    sources: [HEB],
  })) as {
    evidence: {
      reader_reference: string;
      span: {segments: {unit_id: string}[]};
    }[];
  };
}

function mappedFixture(title = false, gapBetween = false, narrow = false) {
  const {env, db} = buildPassageFixture(false);
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('map','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  db.sqlite
    .prepare(
      `INSERT INTO reader_reference_bases VALUES ('base','map',?,'nrsva/1','syn/1',?, '{}')`,
    )
    .run(
      HEB,
      JSON.stringify({
        ranges: [
          {
            book_id: 'Gen',
            chapter: 1,
            first_verse: 1,
            last_verse: narrow ? 2 : 3,
          },
        ],
      }),
    );
  if (gapBetween) {
    db.sqlite
      .prepare(
        `INSERT INTO reader_reference_links VALUES ('gap-between','map',?,'nrsva/1','Gen.1.2',NULL,'numbered_text',0,'missing','{}','Not supplied')`,
      )
      .run(HEB);
  } else {
    db.sqlite
      .prepare(
        `INSERT INTO reader_reference_links VALUES ('override','map',?,'nrsva/1','Gen.1.2','evidence:heb1#Gen.1.3','numbered_text',0,'exact','{}',NULL)`,
      )
      .run(HEB);
  }
  db.sqlite
    .prepare(
      `INSERT INTO reader_reference_links VALUES ('gap','map',?,'nrsva/1','Gen.1.4',NULL,'numbered_text',0,'missing','{}','Not supplied')`,
    )
    .run(HEB);
  if (title) {
    const text = 'synthetic title';
    const digest = createHash('sha256').update(text).digest('hex');
    db.sqlite
      .prepare(`INSERT INTO text_payloads VALUES (?,?)`)
      .run(digest, text);
    db.sqlite
      .prepare(
        `INSERT INTO native_spans VALUES ('title','map',?,NULL,'superscription','Gen 1 title',0,'syn/1',?,'{}',?,'[]','preserved')`,
      )
      .run(
        HEB,
        JSON.stringify([{unit_id: 'Gen.1.1', start: 0, end: text.length}]),
        digest,
      );
    db.sqlite
      .prepare(
        `INSERT INTO reader_reference_links VALUES ('title-link','map',?,'nrsva/1','Gen.1.1','title','superscription',0,'exact','{}',NULL)`,
      )
      .run(HEB);
  }
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-m','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-m', output_id FROM release_outputs WHERE release_id='rel-p'`,
  );
  db.sqlite.exec(`INSERT INTO release_outputs VALUES ('rel-m','map')`);
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-m' WHERE singleton_id=1`,
  );
  return {env, db};
}

test('alternate 2 Corinthians 13:14 resolves to NRSVA 13:13 with a numbering note', async () => {
  const {env, db} = mappedFixture();
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('alias-map','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  for (const verse of [11, 12, 13]) {
    db.sqlite
      .prepare(
        `INSERT INTO reader_reference_links VALUES (?, 'alias-map', ?, 'nrsva/1', ?, ?, 'numbered_text', 0, 'exact', '{}', NULL)`,
      )
      .run(
        `alias-${verse}`,
        HEB,
        `2Cor.13.${verse}`,
        `evidence:heb1#Gen.1.${verse - 10}`,
      );
  }
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-alias','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-alias', output_id FROM release_outputs WHERE release_id='rel-m'`,
  );
  db.sqlite.exec(
    `INSERT INTO release_outputs VALUES ('rel-alias','alias-map')`,
  );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-alias' WHERE singleton_id=1`,
  );
  for (const [reference, expected] of [
    ['2 Cor 13:14', ['2Cor.13.13']],
    ['2 Cor 13:13', ['2Cor.13.13']],
    ['2 Cor 13:11-14', ['2Cor.13.11', '2Cor.13.12', '2Cor.13.13']],
  ] as const) {
    const batch = (await study(env, {
      mode: 'passage',
      depth: 'focused',
      references: [reference],
      sources: [HEB],
    })) as {
      evidence: {reader_reference?: string}[];
      delivered_scope: {numbering_notes: string[]};
    };
    assert.deepEqual(
      batch.evidence.map(item => item.reader_reference),
      expected,
    );
    assert.match(
      batch.delivered_scope.numbering_notes[0],
      /KJV, ESV and NIV.*13:14/,
    );
    assert.match(batch.delivered_scope.numbering_notes[0], /13:12.*13:13/);
  }
});

function saveLiteraryBody(
  db: ReturnType<typeof mappedFixture>['db'],
  bucket: import('./fixture.ts').MemoryBucket,
  segments: {unit_id: string; start: number; end: number}[],
  long: boolean | number,
  longText: string,
  chunked: boolean,
) {
  const body = new TextEncoder().encode(long ? longText : 'firstXthird');
  db.sqlite
    .prepare(
      `INSERT INTO artifacts VALUES ('lit-body', ?, 'lit', ?, ?, 'text/utf-8', 'synthetic/literary')`,
    )
    .run(HEB, createHash('sha256').update(body).digest('hex'), body.length);
  bucket.objects.set('synthetic/literary', body);
  const ranges = long
    ? [
        {
          segment_ordinal: 0,
          artifact_id: 'lit-body',
          byte_offset: 0,
          byte_length: body.length,
          sha256: createHash('sha256').update(body).digest('hex'),
        },
      ]
    : [
        {
          segment_ordinal: 0,
          artifact_id: 'lit-body',
          byte_offset: 0,
          byte_length: 5,
          sha256: createHash('sha256').update('first').digest('hex'),
        },
        {
          segment_ordinal: 1,
          artifact_id: 'lit-body',
          byte_offset: 6,
          byte_length: 5,
          sha256: createHash('sha256').update('third').digest('hex'),
        },
      ];
  if (long && chunked) {
    const chunks = [];
    let scalar = 0,
      byte = 0;
    for (let i = 0; i < longText.length; i += 512) {
      const part = longText.slice(i, i + 512),
        raw = new TextEncoder().encode(part);
      chunks.push({
        start: scalar,
        end: scalar + Array.from(part).length,
        byte_offset: byte,
        byte_length: raw.length,
        sha256: createHash('sha256').update(raw).digest('hex'),
      });
      scalar += Array.from(part).length;
      byte += raw.length;
    }
    Object.assign(ranges[0], {chunks});
  }
  db.sqlite
    .prepare(
      `INSERT INTO native_spans VALUES ('lit-unit','lit',?,NULL,'literary_unit','Synthetic unit',0,'syn/1',?,?,NULL,?,'extracted')`,
    )
    .run(
      HEB,
      JSON.stringify(segments),
      JSON.stringify({disputed: true}),
      JSON.stringify(ranges),
    );
}

function linkLiteraryFixture(
  db: ReturnType<typeof mappedFixture>['db'],
  long: boolean | number,
) {
  const locate = db.sqlite.prepare(
    'SELECT start_order FROM span_segments WHERE span_id=? AND segment_ordinal=0',
  );
  const insert = db.sqlite.prepare(
    `INSERT INTO span_segments VALUES ('lit-unit', ?, ?, 'literary_unit', ?, ?)`,
  );
  for (const [index, unit] of (long
    ? ['Gen.1.1']
    : ['Gen.1.1', 'Gen.2.1']
  ).entries()) {
    const row = locate.get(`evidence:heb${index + 1}#${unit}`) as {
      start_order: number;
    };
    insert.run(index, HEB, row.start_order, row.start_order + 4);
  }
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-lit','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-lit', output_id FROM release_outputs WHERE release_id='rel-m'`,
  );
  db.sqlite.exec(`INSERT INTO release_outputs VALUES ('rel-lit', 'lit')`);
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-lit' WHERE singleton_id=1`,
  );
}

function literaryFixture(
  useR2 = false,
  corrupt = false,
  long: boolean | number = false,
  chunked = false,
) {
  const {env, db, bucket} = (() => {
    const fixture = mappedFixture();
    return {
      ...fixture,
      bucket: fixture.env
        .PRIVATE_OBJECTS as import('./fixture.ts').MemoryBucket,
    };
  })();
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('lit','evidence',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  const longText = 'αa'.repeat(typeof long === 'number' ? long : 10000);
  const segments = long
    ? [{unit_id: 'Gen.1.1', start: 0, end: Array.from(longText).length}]
    : [
        {unit_id: 'Gen.1.1', start: 0, end: 5},
        {unit_id: 'Gen.2.1', start: 0, end: 5},
      ];
  const text = long ? longText : 'firstthird';
  const digest = createHash('sha256').update(text).digest('hex');
  if (useR2) {
    saveLiteraryBody(db, bucket, segments, long, longText, chunked);
  } else {
    db.sqlite
      .prepare('INSERT INTO text_payloads VALUES (?, ?)')
      .run(digest, text);
    db.sqlite
      .prepare(
        `INSERT INTO native_spans VALUES ('lit-unit','lit',?,NULL,'literary_unit','Synthetic unit',0,'syn/1',?,?,?,'[]','preserved')`,
      )
      .run(
        HEB,
        corrupt ? '[{},{}]' : JSON.stringify(segments),
        JSON.stringify({disputed: true}),
        digest,
      );
  }
  linkLiteraryFixture(db, long);
  return {env, db};
}

const genesisFirstVerse = () => ({
  references: [
    {
      ref: 'Gen.1.1',
      book: 'Gen',
      chapter: 1,
      verse: 1,
      native_units: ['Gen.1.1'],
    },
  ],
  scheme: 'nrsva/1',
  sources: [HEB],
});

test('literary context lookup returns the selected overlapping unit once', async () => {
  const {env} = literaryFixture();
  const session = await ReadSession.open(env);
  const input = genesisFirstVerse();
  const found = await session.query('literary_contexts', input);
  assert.deepEqual(
    found.rows.map(r => r.span_id),
    ['lit-unit'],
  );
  assert.equal(found.more, false);
});

for (const useR2 of [false, true])
  test(`long literary segments continue within the segment from ${useR2 ? 'R2' : 'D1'}`, async () => {
    const {env} = literaryFixture(useR2, false, true);
    const request = {
      mode: 'passage' as const,
      references: ['Gen 1:1'],
      sources: [HEB],
    };
    let continuation: string | undefined;
    let text = '',
      expectedStart = 0,
      delivered = false;
    let contextBatches = 0;
    for (let i = 0; i < 40; i++) {
      const batch = (await study(env, {
        ...request,
        ...(continuation ? {continuation} : {}),
      })) as {
        evidence: {
          role: string;
          reader_reference?: string;
          span: {
            span_id: string;
            segments: {start: number; end: number}[];
            text: string[];
          };
        }[];
        continuation: string | null;
      };
      for (const item of batch.evidence) {
        if (item.span.span_id === 'lit-unit') {
          contextBatches++;
          assert.equal(item.span.segments[0].start, expectedStart);
          expectedStart = item.span.segments[0].end;
          text += item.span.text[0];
        }
        if (item.role === 'requested' && item.reader_reference === 'Gen.1.1')
          delivered = true;
      }
      continuation = batch.continuation ?? undefined;
      if (!continuation) break;
    }
    assert.equal(continuation, undefined);
    assert.equal(text, 'αa'.repeat(10000));
    assert.equal(expectedStart, 20000);
    assert.ok(
      contextBatches < 10,
      `too many context batches: ${contextBatches}`,
    );
    assert.ok(delivered);
  });

test('an R2 range larger than the request allowance is explicitly withheld', async () => {
  const {env} = literaryFixture(true, false, 50000);
  const batch = (await study(env, {
    mode: 'passage',
    references: ['Gen 1:1'],
    sources: [HEB],
  })) as {
    limitations: {state: string; scope: string}[];
    continuation: string | null;
  };
  assert.ok(
    batch.limitations.some(
      l => l.state === 'exceeds_limits' && l.scope === 'lit-unit',
    ),
  );
  assert.ok(batch.continuation);
});

test('a chunked R2 range larger than the request allowance continues with verified text', async () => {
  const {env} = literaryFixture(true, false, 50000, true);
  const request = {
    mode: 'passage' as const,
    references: ['Gen 1:1'],
    sources: [HEB],
  };
  let continuation: string | undefined,
    text = '',
    position = 0,
    contextBatches = 0;
  for (let i = 0; i < 250; i++) {
    const batch = (await study(env, {
      ...request,
      ...(continuation ? {continuation} : {}),
    })) as {
      evidence: {
        span: {
          span_id: string;
          segments: {start: number; end: number}[];
          text: string[];
        };
      }[];
      continuation: string | null;
    };
    for (const e of batch.evidence)
      if (e.span.span_id === 'lit-unit') {
        contextBatches++;
        assert.equal(e.span.segments[0].start, position);
        position = e.span.segments[0].end;
        text += e.span.text[0];
      }
    continuation = batch.continuation ?? undefined;
    if (!continuation) break;
  }
  assert.equal(continuation, undefined);
  assert.equal(position, 100000);
  assert.ok(contextBatches < 40, `too many context batches: ${contextBatches}`);
  assert.equal(text, 'αa'.repeat(50000));
});

test('a damaged R2 chunk is withheld before any text is returned', async () => {
  const {env} = literaryFixture(true, false, 50000, true);
  const bucket = env.PRIVATE_OBJECTS as import('./fixture.ts').MemoryBucket;
  const body = bucket.objects.get('synthetic/literary')!;
  body[0] ^= 1;
  const batch = (await study(env, {
    mode: 'passage',
    references: ['Gen 1:1'],
    sources: [HEB],
  })) as {
    evidence: {span: {span_id: string}}[];
    limitations: {state: string; scope: string}[];
    continuation: string | null;
  };
  assert.ok(
    batch.limitations.some(
      l => l.state === 'corrupt' && l.scope === 'lit-unit',
    ),
  );
  assert.ok(!batch.evidence.some(e => e.span.span_id === 'lit-unit'));
  assert.ok(batch.continuation);
});

test('an unselected literary-unit output cannot supply context', async () => {
  const {env, db} = literaryFixture();
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-m' WHERE singleton_id=1`,
  );
  const session = await ReadSession.open(env);
  const input = genesisFirstVerse();
  assert.equal(
    (await session.query('literary_contexts', input)).rows.length,
    0,
  );
});

test('a corrupt literary unit is withheld and the requested passage remains available', async () => {
  const {env} = literaryFixture(false, true);
  const request = {
    mode: 'passage' as const,
    references: ['Gen 1:1'],
    sources: [HEB],
  };
  const first = (await study(env, request)) as {
    limitations: {state: string; scope: string}[];
    continuation: string;
  };
  assert.ok(
    first.limitations.some(
      l => l.state === 'corrupt' && l.scope === 'lit-unit',
    ),
  );
  assert.ok(first.continuation);
  const next = (await study(env, {
    ...request,
    continuation: first.continuation,
  })) as {
    evidence: {role: string; reader_reference?: string}[];
  };
  assert.ok(
    next.evidence.some(
      e => e.role === 'requested' && e.reader_reference === 'Gen.1.1',
    ),
  );
});

for (const useR2 of [false, true])
  test(`discontinuous literary context is delivered in order from ${useR2 ? 'R2' : 'D1'}`, async () => {
    const {env} = literaryFixture(useR2);
    const request = {
      mode: 'passage' as const,
      references: ['Gen 1:1'],
      sources: [HEB],
    };
    let continuation: string | undefined;
    const parts: {
      text: string;
      unit: string;
      part: number;
      disputed: boolean;
    }[] = [];
    let requested = false,
      contextBatches = 0;
    for (let i = 0; i < 12; i++) {
      const batch = (await study(env, {
        ...request,
        ...(continuation ? {continuation} : {}),
      })) as {
        evidence: {
          kind: string;
          role: string;
          reader_reference?: string;
          literary_part: number;
          span: {
            span_id: string;
            segments: {unit_id: string}[];
            text: string[];
          };
        }[];
        context_scope?: {
          literary_unit?: {
            part: number;
            parts: number;
            basis: {disputed?: boolean};
          };
        };
        continuation: string | null;
      };
      if (batch.evidence.some(item => item.span.span_id === 'lit-unit'))
        contextBatches++;
      for (const item of batch.evidence) {
        if (item.span.span_id === 'lit-unit')
          parts.push({
            text: item.span.text[0],
            unit: item.span.segments[0].unit_id,
            part: item.literary_part,
            disputed:
              batch.context_scope!.literary_unit!.basis.disputed === true,
          });
        if (item.role === 'requested' && item.reader_reference === 'Gen.1.1')
          requested = true;
      }
      continuation = batch.continuation ?? undefined;
      if (!continuation) break;
    }
    assert.equal(continuation, undefined);
    assert.deepEqual(parts, [
      {text: 'first', unit: 'Gen.1.1', part: 1, disputed: true},
      {text: 'third', unit: 'Gen.2.1', part: 2, disputed: true},
    ]);
    assert.equal(requested, true);
    assert.equal(contextBatches, 1);
  });

test('mapping lookup selects checked ranges and selected explicit links, with stable paging and cache', async () => {
  const {env} = mappedFixture();
  const session = await ReadSession.open(env, {
    d1Calls: 10,
    r2Reads: 4,
    pageBytes: 16384,
    r2Bytes: 65536,
    resultBytes: 16384,
    rowsPerQuery: 2,
  });
  const references = [1, 2, 4].map(verse => ({
    ref: `Gen.1.${verse}`,
    book: 'Gen',
    chapter: 1,
    verse,
    native_units: [`Gen.1.${verse}`],
  }));
  const input = {references, scheme: 'nrsva/1', sources: [HEB]};
  const first = await session.query('reader_mappings', input);
  assert.equal(first.more, true);
  assert.deepEqual(
    first.rows.map(r => [r.reader_ref, r.span_id]),
    [
      ['Gen.1.1', 'evidence:heb1#Gen.1.1'],
      ['Gen.1.2', 'evidence:heb1#Gen.1.3'],
    ],
  );
  const last = first.rows.at(-1)!;
  const second = await session.query('reader_mappings', {
    ...input,
    after: [
      Number(last.position),
      String(last.source_revision_id),
      Number(last.role_order),
      Number(last.ordinal),
      String(last.mapping_id),
      String(last.span_id ?? ''),
    ],
  });
  assert.equal(second.rows[0].status, 'missing');
  assert.equal(second.rows[0].span_id, null);
  const calls = session.budget.usage().d1Calls;
  assert.equal(
    JSON.stringify(await session.query('reader_mappings', input)),
    JSON.stringify(first),
  );
  assert.equal(session.budget.usage().d1Calls, calls);
});

test('mapping cursor distinguishes verse spans with the same baseline', async () => {
  const {env, db} = mappedFixture();
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-p' WHERE singleton_id=1`,
  );
  const text = 'alternate',
    digest = createHash('sha256').update(text).digest('hex');
  db.sqlite
    .prepare('INSERT INTO text_payloads VALUES (?, ?)')
    .run(digest, text);
  db.sqlite
    .prepare(
      `INSERT INTO native_spans VALUES ('alternate','map',?,NULL,'verse','Alternate',0,'syn/1',?,'{}',?,'[]','preserved')`,
    )
    .run(
      HEB,
      JSON.stringify([{unit_id: 'Gen.1.1', start: 0, end: text.length}]),
      digest,
    );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-m' WHERE singleton_id=1`,
  );
  const session = await ReadSession.open(env, {
    d1Calls: 10,
    r2Reads: 4,
    pageBytes: 16384,
    r2Bytes: 65536,
    resultBytes: 16384,
    rowsPerQuery: 1,
  });
  const input = genesisFirstVerse();
  const first = await session.query('reader_mappings', input);
  const row = first.rows[0];
  assert.ok(first.more);
  const next = await session.query('reader_mappings', {
    ...input,
    after: [
      Number(row.position),
      String(row.source_revision_id),
      Number(row.role_order),
      Number(row.ordinal),
      String(row.mapping_id),
      String(row.span_id),
    ],
  });
  assert.deepEqual(
    new Set([row.span_id, next.rows[0].span_id]),
    new Set(['alternate', 'evidence:heb1#Gen.1.1']),
  );
});

function fixtureWithPriorityMapping() {
  const {env, db} = mappedFixture();
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-p' WHERE singleton_id=1`,
  );
  const text = 'first mapping',
    data = new TextEncoder().encode(text),
    sha = createHash('sha256').update(data).digest('hex');
  (env.PRIVATE_OBJECTS as import('./fixture.ts').MemoryBucket).objects.set(
    'synthetic/late',
    data,
  );
  db.sqlite
    .prepare(
      `INSERT INTO artifacts VALUES ('z-late', ?, 'map', ?, ?, 'text/utf-8', 'synthetic/late')`,
    )
    .run(HEB, sha, data.length);
  const ranges = [
    {
      segment_ordinal: 0,
      artifact_id: 'z-late',
      byte_offset: 0,
      byte_length: data.length,
      sha256: sha,
    },
  ];
  db.sqlite
    .prepare(
      `INSERT INTO native_spans VALUES ('z-first','map',?,NULL,'verse','First',0,'syn/1',?,'{}',NULL,?,'extracted')`,
    )
    .run(
      HEB,
      JSON.stringify([{unit_id: 'Gen.1.1', start: 0, end: text.length}]),
      JSON.stringify(ranges),
    );
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('map2','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  db.sqlite
    .prepare(
      `INSERT INTO reader_reference_links VALUES ('first-link','map2',?,'nrsva/1','Gen.1.1','z-first','numbered_text',0,'exact','{}',NULL)`,
    )
    .run(HEB);
  db.sqlite.exec(`INSERT INTO release_outputs VALUES ('rel-m','map2')`);
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-m' WHERE singleton_id=1`,
  );
  return env;
}

test('mapped bodies are read in delivery order when R2 reads are limited', async () => {
  const env = fixtureWithPriorityMapping();
  const limits = {
    d1Calls: 10,
    r2Reads: 1,
    pageBytes: 16384,
    r2Bytes: 65536,
    resultBytes: 16384,
    rowsPerQuery: 20,
  };
  const request = {
    mode: 'passage',
    depth: 'focused',
    language: 'en',
    references: ['Gen 1:1-2'],
    sources: [HEB],
    context: false,
  };
  const first = await passageBatch(
    await ReadSession.open(env, limits),
    request,
    null,
    'test',
  );
  assert.ok(
    first.evidence.some(
      e => e.kind === 'source_text' && e.span.span_id === 'z-first',
    ),
  );
  assert.ok(first.continuation);
  const second = await passageBatch(
    await ReadSession.open(env, limits),
    request,
    first.continuation,
    'test',
  );
  assert.ok(
    second.evidence.some(
      e => e.kind === 'source_text' && e.reader_reference === 'Gen.1.2',
    ),
  );
});

test('reader results place a selected superscription before numbered text', async () => {
  const {env} = mappedFixture(true);
  const result = (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: ['Gen 1:1'],
    sources: [HEB],
  })) as {
    evidence: {
      display_role: string;
      reader_reference: string;
      span: {text: string[]};
    }[];
  };
  assert.deepEqual(
    result.evidence.map(e => [e.reader_reference, e.display_role]),
    [
      ['Gen.1.1', 'superscription'],
      ['Gen.1.1', 'numbered_text'],
    ],
  );
  assert.equal(result.evidence[0].span.text[0], 'synthetic title');
});

function fixturePage(
  env: ReturnType<typeof buildPassageFixture>['env'],
  reference: string,
  resultBytes: number,
  rowsPerQuery: number,
) {
  const limits = {
    d1Calls: 10,
    r2Reads: 4,
    pageBytes: 16384,
    r2Bytes: 65536,
    resultBytes,
    rowsPerQuery,
  };
  const request = {
    mode: 'passage',
    depth: 'focused',
    language: 'en',
    references: [reference],
    sources: [HEB],
    context: false,
  };
  return async (cursor: string | null) =>
    passageBatch(await ReadSession.open(env, limits), request, cursor, 'test');
}

test('a page boundary between a superscription and its verse resumes in order', async () => {
  const {env} = mappedFixture(true);
  const page = fixturePage(env, 'Gen 1:1', 16384, 1);
  const first = await page(null);
  assert.equal(first.evidence.length, 1);
  assert.equal(
    first.evidence[0].kind === 'source_text' && first.evidence[0].display_role,
    'superscription',
  );
  assert.ok(first.continuation);
  assert.ok(
    first.limitations.some(l => /incomplete until continuation/.test(l.detail)),
  );
  const second = await page(first.continuation);
  assert.equal(second.evidence.length, 1);
  assert.equal(
    second.evidence[0].kind === 'source_text' &&
      second.evidence[0].display_role,
    'numbered_text',
  );
  assert.equal(second.continuation, null);
});

test('a gap between delivered and deferred evidence is reported once across continuation', async () => {
  const {env} = mappedFixture(false, true);
  const page = fixturePage(env, 'Gen 1:1-3', 4900, 20);
  const first = await page(null);
  assert.equal(first.evidence.length, 1);
  assert.ok(first.continuation);
  assert.equal(first.limitations.filter(l => l.scope === 'Gen.1.2').length, 1);
  const second = await page(first.continuation);
  assert.equal(second.evidence.length, 1);
  assert.equal(second.limitations.filter(l => l.scope === 'Gen.1.2').length, 0);
  assert.equal(second.continuation, null);
});

test('a gap after deferred evidence waits for its own continuation and is not lost', async () => {
  const {env} = mappedFixture();
  const page = fixturePage(env, 'Gen 1:1-4', 4900, 20);
  let continuation: string | null = null;
  let gaps = 0;
  const delivered: string[] = [];
  for (let i = 0; i < 5; i++) {
    const batch = await page(continuation);
    if (i === 0)
      assert.equal(
        batch.limitations.filter(l => l.scope === 'Gen.1.4').length,
        0,
      );
    gaps += batch.limitations.filter(l => l.scope === 'Gen.1.4').length;
    delivered.push(
      ...batch.evidence.map(item =>
        item.kind === 'source_text' ? (item.reader_reference ?? '') : '',
      ),
    );
    continuation = batch.continuation;
    if (!continuation) break;
  }
  assert.equal(continuation, null);
  assert.equal(gaps, 1);
  assert.deepEqual(delivered, ['Gen.1.1', 'Gen.1.2', 'Gen.1.3']);
});

test('passage retrieves a mapped native exception and reports an explicit gap', async () => {
  const {env} = mappedFixture();
  const batch = (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: ['Gen 1:2-4'],
    sources: [HEB],
  })) as {
    evidence: {
      reader_reference: string;
      span: {segments: {unit_id: string}[]};
    }[];
    limitations: {state: string; scope: string}[];
    continuation: string | null;
  };
  assert.deepEqual(
    batch.evidence.map(e => [e.reader_reference, e.span.segments[0].unit_id]),
    [
      ['Gen.1.2', 'Gen.1.3'],
      ['Gen.1.3', 'Gen.1.3'],
    ],
  );
  assert.ok(
    batch.limitations.some(
      l => l.state === 'unresolved_mapping' && l.scope === 'Gen.1.4',
    ),
  );
  assert.equal(batch.continuation, null);
});

test('uncovered references return clearly marked native candidates without overriding checked mappings or gaps', async () => {
  const {env} = mappedFixture();
  const batch = (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: ['Gen 1:2-5'],
    sources: [HEB],
  })) as {
    evidence: {
      reader_reference?: string;
      mapping_status?: string;
      role?: string;
      span: {segments: {unit_id: string}[]};
    }[];
    limitations: {state: string; scope: string; detail: string}[];
  };
  assert.ok(
    batch.evidence.some(
      e =>
        e.reader_reference === 'Gen.1.2' &&
        e.span.segments[0].unit_id === 'Gen.1.3',
    ),
  );
  assert.ok(
    !batch.evidence.some(e => e.span.segments[0].unit_id === 'Gen.1.4'),
    'explicit gap must not be replaced',
  );
  const candidate = batch.evidence.find(
    e => e.span.segments[0].unit_id === 'Gen.1.5',
  );
  assert.equal(candidate?.mapping_status, 'native_candidate');
  assert.equal(candidate?.reader_reference, undefined);
  assert.equal(candidate?.role, 'requested');
  assert.equal(batch.limitations.filter(l => l.scope === 'Gen.1.5').length, 1);
});

test('mapped and uncovered native candidates continue without omission or duplication', async () => {
  const {env} = mappedFixture();
  const request = {
    mode: 'passage' as const,
    depth: 'focused',
    references: ['Gen 1'],
    sources: [HEB],
  };
  const candidates: string[] = [];
  let token: string | undefined;
  for (let i = 0; i < 20; i++) {
    const result = (await study(env, {
      ...request,
      ...(token ? {continuation: token} : {}),
    })) as {
      evidence: {
        mapping_status?: string;
        reader_reference?: string;
        span: {segments: {unit_id: string}[]};
      }[];
      continuation: string | null;
    };
    for (const e of result.evidence)
      if (e.mapping_status === 'native_candidate') {
        assert.equal(e.reader_reference, undefined);
        candidates.push(e.span.segments[0].unit_id);
      }
    token = result.continuation ?? undefined;
    if (!token) break;
  }
  assert.equal(token, undefined);
  assert.equal(candidates.length, 27);
  assert.equal(new Set(candidates).size, 27);
  for (let verse = 5; verse <= 31; verse++)
    assert.ok(candidates.includes(`Gen.1.${verse}`));
});

test('native fallback does not repeat a span used by a checked mapping', async () => {
  const {env} = mappedFixture(false, false, true);
  const result = (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: ['Gen 1:2-3'],
    sources: [HEB],
  })) as {
    evidence: {span: {segments: {unit_id: string}[]}}[];
    limitations: {scope: string}[];
  };
  assert.deepEqual(
    result.evidence.map(e => e.span.segments[0].unit_id),
    ['Gen.1.3'],
  );
  assert.ok(result.limitations.some(l => l.scope === 'Gen.1.3'));
});

test('native fallback does not repeat a checked span from an earlier page', async () => {
  const {env} = mappedFixture(false, false, true);
  const limits = {
    d1Calls: 10,
    r2Reads: 4,
    pageBytes: 16384,
    r2Bytes: 65536,
    resultBytes: 12000,
    rowsPerQuery: 1,
  };
  const request = {
    mode: 'passage',
    depth: 'focused',
    language: 'en',
    references: ['Gen 1:2-3'],
    sources: [HEB],
    context: false,
  };
  const first = await passageBatch(
    await ReadSession.open(env, limits),
    request,
    null,
    'test',
  );
  assert.ok(first.continuation);
  assert.equal(first.evidence.length, 1);
  const second = await passageBatch(
    await ReadSession.open(env, limits),
    request,
    first.continuation,
    'test',
  );
  assert.equal(second.evidence.length, 0);
  assert.ok(second.limitations.some(l => l.scope === 'Gen.1.3'));
  assert.equal(second.continuation, null);
});

test('source filtering and release selection never substitute another source or unselected text', async () => {
  const {env, db} = mappedFixture();
  const session = await ReadSession.open(env);
  const references = [
    {
      ref: 'Gen.1.2',
      book: 'Gen',
      chapter: 1,
      verse: 2,
      native_units: ['Gen.1.2'],
    },
  ];
  const other = await session.query('reader_mappings', {
    references,
    scheme: 'nrsva/1',
    sources: [GRK],
  });
  assert.equal(other.rows[0].status, 'uncovered');
  assert.equal(other.rows[0].span_id, null);
  db.sqlite
    .prepare(
      `INSERT INTO releases VALUES ('rel-no-text','m','r',?,'c','q','s')`,
    )
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(`INSERT INTO release_outputs VALUES ('rel-no-text','map')`);
  db.sqlite.exec(
    `INSERT INTO release_outputs VALUES ('rel-no-text','evidence:heb2')`,
  );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-no-text' WHERE singleton_id=1`,
  );
  const next = await ReadSession.open(env);
  const absent = await next.query('reader_mappings', {
    references,
    scheme: 'nrsva/1',
    sources: [HEB],
  });
  assert.equal(absent.rows[0].status, 'exact');
  assert.equal(
    absent.rows[0].span_id,
    null,
    'link target is withheld when its output is not selected',
  );
});

test('Isaiah and First Samuel retrieve their own reader mappings', async () => {
  const {env, db} = mappedFixture();
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('book-map','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  const link = db.sqlite.prepare(
    `INSERT INTO reader_reference_links VALUES (?, 'book-map', ?, 'nrsva/1', ?, ?, 'numbered_text', 0, 'exact', '{}', NULL)`,
  );
  link.run('isa', HEB, 'Isa.1.1', 'evidence:heb1#Gen.1.1');
  link.run('sam', HEB, '1Sam.1.1', 'evidence:heb1#Gen.1.2');
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-books','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-books', output_id FROM release_outputs WHERE release_id='rel-m'`,
  );
  db.sqlite.exec(
    `INSERT INTO release_outputs VALUES ('rel-books', 'book-map')`,
  );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-books' WHERE singleton_id=1`,
  );
  for (const [input, expectedRef, expectedUnit] of [
    ['Isa', 'Isa.1.1', 'Gen.1.1'],
    ['Isaiah', 'Isa.1.1', 'Gen.1.1'],
    ['1Sa', '1Sam.1.1', 'Gen.1.2'],
    ['1 Samuel', '1Sam.1.1', 'Gen.1.2'],
  ]) {
    const result = await mappedPassage(env, `${input} 1:1`);
    assert.deepEqual(
      result.evidence.map(e => [
        e.reader_reference,
        e.span.segments[0].unit_id,
      ]),
      [[expectedRef, expectedUnit]],
      input,
    );
  }
});

test('a warm mapped passage remains available with only the current-release D1 call allowed', async () => {
  const {env} = mappedFixture();
  const request = {
    mode: 'passage' as const,
    depth: 'focused',
    references: ['Gen 1:2'],
    sources: [HEB],
  };
  let cold = 0;
  const first = await study(env, request, usage => {
    cold = usage.d1Calls;
  });
  assert.equal(
    cold,
    4,
    'current (with the lookup outputs), mapping, spans and notes',
  );
  env.MAX_D1_CALLS = 1;
  let warm = 0;
  const again = await study(env, request, usage => {
    warm = usage.d1Calls;
  });
  assert.deepEqual(again, first);
  assert.equal(
    warm,
    1,
    'cached mapping, span and note reads need no further D1 calls',
  );
});

/** The query plan of one allowlisted statement for release `rel-scale`. */
function planOf(
  db: ReturnType<typeof buildPassageFixture>['db'],
  name: 'lookup_rows',
  input: Parameters<(typeof QUERIES)['lookup_rows']['params']>[0],
): string {
  return db.sqlite
    .prepare(`EXPLAIN QUERY PLAN ${QUERIES[name].sql}`)
    .all(
      ...(['rel-scale', ...QUERIES[name].params(input), 51] as (
        string | number | null
      )[]),
    )
    .map(row => String(row.detail))
    .join('\n');
}

test('full-corpus baseline fixture uses indexed source, mapping and verse seeks', async () => {
  const {env, db} = mappedFixture();
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-scale','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-scale', output_id FROM release_outputs WHERE release_id='rel-m'`,
  );
  for (let i = 0; i < 65; i++) {
    const output = `extra-map-${i}`;
    db.sqlite
      .prepare(
        `INSERT INTO prepared_outputs VALUES (?, 'reader_reference', ?, 'fixture/1', '{}','{}','{}')`,
      )
      .run(output, JSON.stringify([HEB]));
    db.sqlite
      .prepare(
        `INSERT INTO reader_reference_bases VALUES (?, ?, ?, 'nrsva/1', 'syn/1', ?, '{}')`,
      )
      .run(
        `${output}:base`,
        output,
        HEB,
        JSON.stringify({
          ranges: [
            {book_id: `Book${i}`, chapter: 1, first_verse: 1, last_verse: 20},
          ],
        }),
      );
    db.sqlite
      .prepare(`INSERT INTO release_outputs VALUES ('rel-scale', ?)`)
      .run(output);
  }
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-scale' WHERE singleton_id=1`,
  );
  const input = genesisFirstVerse();
  const args = ['rel-scale', ...QUERIES.reader_mappings.params(input), 21];
  const plan = db.sqlite
    .prepare(`EXPLAIN QUERY PLAN ${QUERIES.reader_mappings.sql}`)
    .all(...(args as (string | number | null)[]))
    .map(row => String(row.detail))
    .join('\n');
  assert.match(plan, /SEARCH b USING INDEX reader_reference_bases_lookup/);
  assert.match(
    plan,
    /SEARCH l USING INDEX sqlite_autoindex_reader_reference_links_2/,
  );
  assert.match(plan, /SEARCH n USING INDEX native_spans_verse_unit/);
  assert.match(plan, /SEARCH used USING INDEX reader_reference_links_span/);
  const lookupPlan = planOf(db, 'lookup_rows', {
    orders: [{order: 1, sources: null}],
  });
  assert.match(
    lookupPlan,
    /SEARCH l USING INDEX passage_lookup_order \(reader_order=\?\)\n(.*\n)*SEARCH ro USING COVERING INDEX sqlite_autoindex_release_outputs_1 \(release_id=\? AND output_id=\?\)/,
  );
  assert.doesNotMatch(
    plan,
    /SEARCH ro USING COVERING INDEX sqlite_autoindex_release_outputs_1 \(release_id=\?\)\n/,
  );
  const result = await (
    await ReadSession.open(env)
  ).query('reader_mappings', input);
  assert.deepEqual(
    result.rows.map(r => r.reader_ref),
    ['Gen.1.1'],
  );
});

test('multi-source mapped chapters continue without losing or repeating a mapping', async () => {
  const {env, db} = mappedFixture();
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('map2','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([GRK]));
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('map3','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  db.sqlite
    .prepare(
      `INSERT INTO reader_reference_bases VALUES ('base3','map3',?,'nrsva/1','syn/1',?, '{}')`,
    )
    .run(
      HEB,
      JSON.stringify({
        ranges: [{book_id: 'Gen', chapter: 1, first_verse: 5, last_verse: 31}],
      }),
    );
  const add = db.sqlite.prepare(
    `INSERT INTO reader_reference_links VALUES (?, 'map2', ?, 'nrsva/1', ?, ?, 'numbered_text', 0, 'exact', '{}', NULL)`,
  );
  for (let verse = 1; verse <= 3; verse++)
    add.run(`g${verse}`, GRK, `Gen.1.${verse}`, `evidence:grk1#Mat.1.${verse}`);
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-multi','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-multi', output_id FROM release_outputs WHERE release_id='rel-m'`,
  );
  db.sqlite.exec(`INSERT INTO release_outputs VALUES ('rel-multi', 'map2')`);
  db.sqlite.exec(`INSERT INTO release_outputs VALUES ('rel-multi', 'map3')`);
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-multi' WHERE singleton_id=1`,
  );
  const request = {
    mode: 'passage' as const,
    depth: 'focused',
    references: ['Gen 1'],
    sources: [HEB, GRK],
  };
  let token: string | undefined;
  const found: string[] = [];
  for (let i = 0; i < 10; i++) {
    const result = (await study(env, {
      ...request,
      ...(token ? {continuation: token} : {}),
    })) as {
      evidence: {
        reader_reference: string;
        span: {source_revision_id: string};
      }[];
      continuation: string | null;
    };
    found.push(
      ...result.evidence.map(
        e => `${e.reader_reference}:${e.span.source_revision_id}`,
      ),
    );
    token = result.continuation ?? undefined;
    if (!token) break;
  }
  assert.equal(token, undefined);
  assert.equal(found.length, 33);
  assert.equal(new Set(found).size, 33);
  for (let verse = 1; verse <= 31; verse++)
    if (verse !== 4) assert.ok(found.includes(`Gen.1.${verse}:${HEB}`));
  for (let verse = 1; verse <= 3; verse++)
    assert.ok(found.includes(`Gen.1.${verse}:${GRK}`));
});

/** A release where reader Malachi 4:1-6 maps to native 3:19-24 by explicit links. */
function malachiRelease() {
  const {env, db} = mappedFixture();
  const prepared = db.sqlite.prepare(
    `INSERT INTO prepared_outputs VALUES (?, ?, ?, 'fixture/1','{}','{}','{}')`,
  );
  prepared.run('mal-text', 'evidence', JSON.stringify([HEB]));
  prepared.run('mal-map', 'reader_reference', JSON.stringify([HEB]));
  const payload = db.sqlite.prepare('INSERT INTO text_payloads VALUES (?, ?)');
  const span = db.sqlite.prepare(
    `INSERT INTO native_spans VALUES (?, 'mal-text', ?, NULL, 'verse', ?, ?, 'syn/1', ?, '{}', ?, '[]', 'preserved')`,
  );
  const link = db.sqlite.prepare(
    `INSERT INTO reader_reference_links VALUES (?, 'mal-map', ?, 'nrsva/1', ?, ?, 'numbered_text', 0, 'exact', '{}', NULL)`,
  );
  for (let verse = 1; verse <= 6; verse++) {
    const unit = `Mal.3.${verse + 18}`;
    const text = `synthetic ${unit}`;
    const digest = createHash('sha256').update(text).digest('hex');
    payload.run(digest, text);
    span.run(
      `mal-span-${verse}`,
      HEB,
      unit,
      verse,
      JSON.stringify([{unit_id: unit, start: 0, end: text.length}]),
      digest,
    );
    link.run(`mal-link-${verse}`, HEB, `Mal.4.${verse}`, `mal-span-${verse}`);
  }
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-mal','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-mal', output_id FROM release_outputs WHERE release_id='rel-m'`,
  );
  db.sqlite.exec(
    `INSERT INTO release_outputs VALUES ('rel-mal', 'mal-text'), ('rel-mal', 'mal-map')`,
  );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-mal' WHERE singleton_id=1`,
  );
  return {env, db};
}

test('Malachi reader chapter 4 resolves to native chapter 3 in a synthetic release', async () => {
  const {env} = malachiRelease();
  const result = await mappedPassage(env, 'Mal 4:1-6');
  assert.deepEqual(
    result.evidence.map(e => [e.reader_reference, e.span.segments[0].unit_id]),
    Array.from({length: 6}, (_, i) => [`Mal.4.${i + 1}`, `Mal.3.${i + 19}`]),
  );
});

/** Select a release that adds a passage lookup for Malachi 4: every verse but 4:3, and a
 *  second target row for 4:6. */
function selectMalachiLookup(db: ReturnType<typeof malachiRelease>['db']) {
  const orders = [1, 6].map(verse => readerOrder(`Mal.4.${verse}`)!);
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('mal-lookup','passage_lookup',?,'fixture/1','{}',?,'{}')`,
    )
    .run(
      JSON.stringify([HEB]),
      JSON.stringify({source_revision_id: HEB, reader_order_range: orders}),
    );
  const row = db.sqlite.prepare(
    `INSERT INTO passage_lookup VALUES ('mal-lookup', ?, 'nrsva/1', ?, 'numbered_text', ?, ?, ?, ?, ?, 'exact',
      NULL, ?, NULL, NULL, ?, NULL, 'empty', NULL, '[]')`,
  );
  for (const [verse, ordinal] of [
    [1, 0],
    [2, 0],
    [4, 0],
    [5, 0],
    [6, 0],
    [6, 1],
  ]) {
    const span = `mal-span-${verse}`;
    const content = db.sqlite
      .prepare('SELECT content_id FROM native_spans WHERE id = ?')
      .get(span)!.content_id;
    const basis = {
      mapping_id: `mal-link-${verse}`,
      mapping_kind: 'link',
      evidence: {via: 'lookup'},
    };
    row.run(
      HEB,
      orders[0] + verse - 1,
      ordinal,
      `Mal.4.${verse}`,
      `Mal.3.${verse + 18}`,
      span,
      span,
      JSON.stringify(basis),
      content,
    );
  }
  db.sqlite
    .prepare(
      `INSERT INTO releases VALUES ('rel-mal-lookup','m','r',?,'c','q','s')`,
    )
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-mal-lookup', output_id FROM release_outputs WHERE release_id='rel-mal'`,
  );
  db.sqlite.exec(
    `INSERT INTO release_outputs VALUES ('rel-mal-lookup', 'mal-lookup')`,
  );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-mal-lookup' WHERE singleton_id=1`,
  );
}

test('a selected passage lookup answers Malachi 4 by key in the same shape, falling back per verse', async () => {
  const {env, db} = malachiRelease();
  const result = await mappedPassage(env, 'Mal 4:1-6');
  // A selected passage lookup answers the same verses by key, in the same shape. Malachi 4:3
  // has no row and keeps the checked-mapping path; a second target row of 4:6 appears once.
  selectMalachiLookup(db);
  const looked = (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: ['Mal 4:1-6'],
    sources: [HEB],
  })) as {evidence: Record<string, unknown>[]};
  assert.deepEqual(
    looked.evidence.map(e => [e.reader_reference, e.mapping_basis]),
    Array.from({length: 6}, (_, i) => [
      `Mal.4.${i + 1}`,
      i === 2 ? {} : {via: 'lookup'},
    ]),
  );
  // Everything else equals the checked-mapping answer above.
  const stripped = (evidence: Record<string, unknown>[]) =>
    evidence.map(item => {
      const copy = {...item};
      delete copy.mapping_basis;
      return copy;
    });
  assert.deepEqual(
    stripped(looked.evidence),
    stripped(result.evidence as unknown as Record<string, unknown>[]),
  );
});

test('an extracted mapping slice retains the selected native verse notes with their scope', async () => {
  const {env, db} = buildPassageFixture(false);
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('slice-map','reader_reference',?, 'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  const text = 'synthetic slice';
  const digest = createHash('sha256').update(text).digest('hex');
  db.sqlite
    .prepare('INSERT INTO text_payloads VALUES (?, ?)')
    .run(digest, text);
  db.sqlite
    .prepare(
      `INSERT INTO native_spans VALUES ('slice','slice-map',?,NULL,'numbered_text','Gen 1:2 slice',0,'syn/1',?,'{}',?,'[]','extracted')`,
    )
    .run(
      HEB,
      JSON.stringify([{unit_id: 'Gen.1.2', start: 0, end: text.length}]),
      digest,
    );
  db.sqlite
    .prepare(
      `INSERT INTO reader_reference_links VALUES ('slice-link','slice-map',?,'nrsva/1','Gen.1.2','slice','numbered_text',0,'partial','{}',NULL)`,
    )
    .run(HEB);
  db.sqlite
    .prepare(`INSERT INTO releases VALUES ('rel-slice','m','r',?,'c','q','s')`)
    .run(
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-slice', output_id FROM release_outputs WHERE release_id='rel-p'`,
  );
  db.sqlite.exec(
    `INSERT INTO release_outputs VALUES ('rel-slice', 'slice-map')`,
  );
  db.sqlite.exec(
    `UPDATE release_selection SET current_release_id='rel-slice' WHERE singleton_id=1`,
  );
  const result = (await study(env, {
    mode: 'passage',
    depth: 'focused',
    references: ['Gen 1:2'],
    sources: [HEB],
  })) as {
    evidence: {annotations: {kind: string; native_span_id?: string}[]}[];
  };
  assert.equal(result.evidence[0].annotations[0].kind, 'textual_variants');
  assert.equal(
    result.evidence[0].annotations[0].native_span_id,
    'evidence:heb1#Gen.1.2',
  );
});

/** Select a new release over the current one plus `outputs`, less `drop`, with the reader catalogue. */
function selectWith(
  db: ReturnType<typeof buildPassageFixture>['db'],
  id: string,
  outputs: string[],
  drop: string[] = [],
) {
  const current = String(
    db.sqlite
      .prepare('SELECT current_release_id AS id FROM release_selection')
      .get()!.id,
  );
  db.sqlite
    .prepare(`INSERT INTO releases VALUES (?,'m','r',?,'c','q','s')`)
    .run(
      id,
      JSON.stringify({evidence_records: '1', reader_scheme_version: 'nrsva/1'}),
    );
  db.sqlite
    .prepare(
      `INSERT INTO release_outputs SELECT ?, output_id FROM release_outputs
        WHERE release_id = ? AND output_id NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(id, current, JSON.stringify(drop));
  for (const output of outputs)
    db.sqlite
      .prepare('INSERT INTO release_outputs VALUES (?, ?)')
      .run(id, output);
  db.sqlite
    .prepare(
      'UPDATE release_selection SET current_release_id = ? WHERE singleton_id = 1',
    )
    .run(id);
}

/** Reader Gen 1:2 maps to part of native Gen 1:2, which carries a textual note. */
function partVerseRelease() {
  const {env, db} = buildPassageFixture(false);
  const verse = db.sqlite
    .prepare(
      `SELECT id, coordinate_version, content_id, body_ranges_json FROM native_spans WHERE id = 'evidence:heb1#Gen.1.2'`,
    )
    .get()!;
  const text = 'syn';
  const digest = createHash('sha256').update(text).digest('hex');
  db.sqlite
    .prepare('INSERT INTO text_payloads VALUES (?, ?)')
    .run(digest, text);
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('part-map','reader_reference',?,'fixture/1','{}','{}','{}')`,
    )
    .run(JSON.stringify([HEB]));
  db.sqlite
    .prepare(
      `INSERT INTO native_spans VALUES ('part-map#Gen.1.2', 'part-map', ?, NULL, 'numbered_text', 'Gen.1.2', 0, ?, ?, '{}', ?, '[]', 'extracted')`,
    )
    .run(
      HEB,
      verse.coordinate_version,
      JSON.stringify([{unit_id: 'Gen.1.2', start: 0, end: 3}]),
      digest,
    );
  db.sqlite
    .prepare(
      `INSERT INTO reader_reference_links VALUES ('part-link','part-map',?,'nrsva/1','Gen.1.2','part-map#Gen.1.2','numbered_text',0,'exact','{}',NULL)`,
    )
    .run(HEB);
  selectWith(db, 'rel-part', ['part-map']);
  return {env, db, verse};
}

/** Add a lookup output for reader Gen 1:2 with the part row, in a new selected release. */
function selectPartLookup(
  db: ReturnType<typeof buildPassageFixture>['db'],
  verse: Record<string, unknown>,
) {
  const order = readerOrder('Gen.1.2')!;
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('part-lookup','passage_lookup',?,'fixture/1','{}',?,'{}')`,
    )
    .run(
      JSON.stringify([HEB]),
      JSON.stringify({
        source_revision_id: HEB,
        reader_order_range: [order, order],
      }),
    );
  const ranges = String(verse.body_ranges_json);
  db.sqlite
    .prepare(
      `INSERT INTO passage_lookup VALUES ('part-lookup', ?, 'nrsva/1', ?, 'numbered_text', 0, 'Gen.1.2', 'Gen.1.2',
        'evidence:heb1#Gen.1.2', 'part-map#Gen.1.2', 'exact', NULL, ?, 0, 3, ?, ?, 'present', 'evidence:heb1', '[]')`,
    )
    .run(
      HEB,
      order,
      JSON.stringify({
        mapping_id: 'part-link',
        mapping_kind: 'link',
        evidence: {},
      }),
      (verse.content_id as string | null) ?? null,
      ranges === '[]' ? null : ranges,
    );
  selectWith(db, 'rel-part-lookup', ['part-lookup']);
}

type Answer = {evidence: Record<string, unknown>[]};
const askGenesis = (
  env: ReturnType<typeof partVerseRelease>['env'],
  onUsage?: (usage: BudgetUsage) => void,
  depth = 'focused',
) =>
  study(
    env,
    {
      mode: 'passage',
      depth,
      references: ['Gen 1:1', 'Gen 1:2'],
      sources: [HEB],
    },
    onUsage,
  ) as Promise<Answer>;

test('a part verse with notes gives the same evidence through the lookup, beside a checked-mapping verse, within the D1 allowance', async () => {
  // Standard and comprehensive also look for a literary unit first; this fixture has none.
  for (const [depth, expected] of [
    ['focused', 5],
    ['standard', 6],
    ['comprehensive', 6],
  ] as const) {
    const {env, db, verse} = partVerseRelease();
    env.MAX_D1_CALLS = 6;
    const checked = await askGenesis(env, undefined, depth);
    selectPartLookup(db, verse);
    let calls = 0;
    const looked = await askGenesis(
      env,
      usage => {
        calls = usage.d1Calls;
      },
      depth,
    );
    assert.deepEqual(looked.evidence, checked.evidence, depth);
    assert.equal(calls, expected, depth);
    const part = looked.evidence.find(
      item => (item.span as {span_id: string}).span_id === 'part-map#Gen.1.2',
    );
    assert.deepEqual(
      (part?.annotations as {native_span_id?: string}[]).map(
        note => note.native_span_id,
      ),
      ['evidence:heb1#Gen.1.2'],
      depth,
    );
  }
});

test('named sources the lookup answers for every verse need no checked-mapping read, and warm only the current read', async () => {
  const {env, db, verse} = partVerseRelease();
  selectPartLookup(db, verse);
  let calls = 0;
  const ask = () =>
    study(
      env,
      {
        mode: 'passage',
        depth: 'focused',
        references: ['Gen 1:2'],
        sources: [HEB],
      },
      usage => {
        calls = usage.d1Calls;
      },
    ) as Promise<Answer>;
  const answer = await ask();
  assert.equal(answer.evidence.length, 1);
  assert.equal(calls, 3, 'current, lookup rows with notes, spans');
  env.MAX_D1_CALLS = 1;
  assert.deepEqual(await ask(), answer);
  assert.equal(calls, 1, 'the page read whole in this release is cached');
});

/** Reader Gen 2:6 is a gap: its native verse has no base wording, and its notes hold the wording
 *  of a second text (the shape Susanna 1:1 has: a verse only Theodotion prints). */
function selectNotedGap(
  db: ReturnType<typeof buildPassageFixture>['db'],
  route: 'lookup' | 'checked',
) {
  const order = readerOrder('Gen.2.6')!;
  const run = (sql: string, ...values: (string | number | null)[]) =>
    db.sqlite.prepare(sql).run(...values);
  run(
    `INSERT INTO prepared_outputs VALUES ('gap-text','evidence',?,'fixture/1','{}','{}','{}')`,
    JSON.stringify([HEB]),
  );
  run(
    `INSERT INTO native_spans VALUES ('gap-text#Gen.2.6','gap-text',?,NULL,'verse','Gen 2:6',0,'syn:heb-verses/1',?,?,NULL,'[]','gap')`,
    HEB,
    JSON.stringify([{unit_id: 'Gen.2.6', start: 0, end: 0}]),
    JSON.stringify({gap: 'No base-text wording in this verse'}),
  );
  run(
    `INSERT INTO span_segments VALUES ('gap-text#Gen.2.6',0,?,'verse',900,900)`,
    HEB,
  );
  run(
    `INSERT INTO coverage VALUES ('gap-text',?,?,'source_context','available','syn:method/1',NULL,'[]',NULL)`,
    HEB,
    JSON.stringify({
      coordinate_version: 'syn:heb-verses/1',
      unit_ids: ['Gen.2.6'],
    }),
  );
  run(
    `INSERT INTO annotations (id, output_id, source_revision_id, span_id, kind, provider, basis_json, details_json)
     VALUES ('gap-note','gap-text',?,'gap-text#Gen.2.6','textual_variants','syn-provider','{}',?)`,
    HEB,
    JSON.stringify({
      words: [{row: 1, type: 'T', word: 'second', editions: 'Theodotion'}],
    }),
  );
  if (route === 'lookup') {
    run(
      `INSERT INTO prepared_outputs VALUES ('noted-gap-lookup','passage_lookup',?,'fixture/1','{}',?,'{}')`,
      JSON.stringify([HEB]),
      JSON.stringify({
        source_revision_id: HEB,
        reader_order_range: [order, order],
      }),
    );
    run(
      `INSERT INTO passage_lookup VALUES ('noted-gap-lookup', ?, 'nrsva/1', ?, 'numbered_text', 0, 'Gen.2.6', 'Gen.2.6',
      'gap-text#Gen.2.6', NULL, 'missing', 'No verse in the base text', ?, NULL, NULL, NULL, NULL, 'present', 'gap-text', '[]')`,
      HEB,
      order,
      JSON.stringify({mapping_id: 'gap-link', evidence: {}}),
    );
    selectWith(db, 'rel-noted-gap', ['gap-text', 'noted-gap-lookup']);
  } else {
    run(
      `INSERT INTO prepared_outputs VALUES ('gap-map','reader_reference',?,'fixture/1','{}','{}','{}')`,
      JSON.stringify([HEB]),
    );
    run(
      `INSERT INTO reader_reference_links VALUES ('gap-link','gap-map',?,'nrsva/1','Gen.2.6',NULL,'numbered_text',0,'missing',?,'No verse in the base text')`,
      HEB,
      JSON.stringify({native_units: ['Gen.2.6']}),
    );
    selectWith(db, 'rel-noted-gap', ['gap-text', 'gap-map']);
  }
}

for (const route of ['lookup', 'checked'] as const)
  test(`a gap a second text fills is still reported as a gap, and its verse follows with the notes (${route} route)`, async () => {
    const {env, db} = buildPassageFixture(false);
    selectNotedGap(db, route);
    const answer = (await study(env, {
      mode: 'passage',
      depth: 'focused',
      references: ['Gen 2:6'],
      sources: [HEB],
    })) as Answer & {
      limitations: {state: string; scope: string; detail: string}[];
    };
    assert.equal(answer.evidence.length, 1);
    const [item] = answer.evidence;
    assert.deepEqual(
      [
        (item.span as {span_id: string; reading_kind: string}).span_id,
        (item.span as {reading_kind: string}).reading_kind,
        (item.span as {text: unknown}).text,
        item.reader_reference,
        item.mapping_status,
      ],
      ['gap-text#Gen.2.6', 'gap', null, 'Gen.2.6', 'missing'],
    );
    assert.deepEqual(
      (item.annotations as {kind: string; details: unknown}[]).map(note => [
        note.kind,
        note.details,
      ]),
      [
        [
          'textual_variants',
          {
            words: [
              {row: 1, type: 'T', word: 'second', editions: 'Theodotion'},
            ],
          },
        ],
      ],
    );
    const gaps = answer.limitations.filter(limit =>
      limit.detail.includes('No verse in the base text'),
    );
    assert.equal(gaps.length, 1);
  });

test('a lookup output the release drops stops answering, and an unchanged one still does', async () => {
  const {env, db, verse} = partVerseRelease();
  const checked = await askGenesis(env);
  selectPartLookup(db, verse);
  // A second lookup output records Gen 1:1 as a gap, so its answer differs while selected.
  db.sqlite
    .prepare(
      `INSERT INTO prepared_outputs VALUES ('gap-lookup','passage_lookup',?,'fixture/1','{}',?,'{}')`,
    )
    .run(
      JSON.stringify([HEB]),
      JSON.stringify({source_revision_id: HEB, reader_order_range: [0, 0]}),
    );
  db.sqlite
    .prepare(
      `INSERT INTO passage_lookup VALUES ('gap-lookup', ?, 'nrsva/1', 0, 'numbered_text', 0, 'Gen.1.1', NULL,
        NULL, NULL, 'missing', 'fixture gap', ?, NULL, NULL, NULL, NULL, NULL, NULL, '[]')`,
    )
    .run(HEB, JSON.stringify({mapping_id: 'gap', evidence: {}}));
  selectWith(db, 'rel-gap', ['gap-lookup']);
  assert.notDeepEqual((await askGenesis(env)).evidence, checked.evidence);
  selectWith(db, 'rel-dropped', [], ['gap-lookup']);
  assert.deepEqual((await askGenesis(env)).evidence, checked.evidence);
  // The dropped output's rows are no longer found; the unchanged output's are.
  const order = readerOrder('Gen.1.2')!;
  const session = await ReadSession.open(env);
  const found = await session.query('lookup_rows', {
    orders: [
      {order: 0, sources: [HEB]},
      {order, sources: [HEB]},
    ],
  });
  assert.deepEqual(
    [...new Set(found.rows.map(row => row.output_id))],
    ['part-lookup'],
  );
  // A verse's rows come only for the sources it is read from (P14).
  const other = await session.query('lookup_rows', {
    orders: [{order, sources: [GRK]}],
  });
  assert.deepEqual(other.rows, []);
});
