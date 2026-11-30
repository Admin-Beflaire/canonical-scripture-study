/** P14: a passage request reads only the sources whose book list holds the requested book. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {study} from '../../services/study/src/coordinator.ts';
import {buildPassageFixture, GRK, HEB} from './passage-fixture.ts';

interface Answer {
  evidence: {
    span: {source_revision_id: string; segments: {unit_id: string}[]};
    mapping_status: string;
  }[];
  limitations: {scope: string; detail: string}[];
  delivered_scope: {sources: string[]};
  continuation: string | null;
}

const verses = (book: string, chapter: number, count: number) =>
  Array.from({length: count}, (_, i) => `${book}.${chapter}.${i + 1}`);

/** The passage fixture (HEB holds Genesis, GRK Matthew 1:1-3), plus GRK native text of Hebrews
 *  1:1-14 and 2:1-11 without any reader record, and a GRK reader link naming only Jude 1:1. */
function booksFixture() {
  const {env, db} = buildPassageFixture();
  const run = (sql: string, ...values: (string | number)[]) =>
    db.sqlite.prepare(sql).run(...values);
  const units = [...verses('Heb', 1, 14), ...verses('Heb', 2, 11)];
  const extent = JSON.stringify({coordinate_version: 'syn/1', unit_ids: units});
  run(
    `INSERT INTO prepared_outputs VALUES ('evidence:grk-heb','evidence',?,'syn:method/1','{}',?,'{}')`,
    JSON.stringify([GRK]),
    extent,
  );
  units.forEach((unit, i) => {
    const text = `synthetic ${unit}`;
    run(`INSERT OR IGNORE INTO text_payloads VALUES (?,?)`, sha(text), text);
    run(
      `INSERT INTO native_spans VALUES (?, 'evidence:grk-heb', ?, NULL, 'verse', ?, ?, 'syn/1', ?, '{}', ?, '[]', 'extracted')`,
      `evidence:grk-heb#${unit}`,
      GRK,
      unit,
      i,
      JSON.stringify([{unit_id: unit, start: 0, end: text.length}]),
      sha(text),
    );
    run(
      `INSERT INTO span_segments VALUES (?, 0, ?, 'verse', ?, ?)`,
      `evidence:grk-heb#${unit}`,
      GRK,
      1000 + i * 100,
      1000 + i * 100 + text.length - 1,
    );
  });
  run(
    `INSERT INTO coverage VALUES ('evidence:grk-heb', ?, ?, 'source_context', 'available', 'syn:method/1', NULL, '[]', NULL)`,
    GRK,
    extent,
  );
  run(
    `INSERT INTO prepared_outputs VALUES ('jude-link','reader_reference',?,'syn:method/1','{}','{}','{}')`,
    JSON.stringify([GRK]),
  );
  run(
    `INSERT INTO reader_reference_links VALUES ('jude','jude-link',?,'nrsva/1','Jude.1.1',NULL,'numbered_text',0,'missing','{}','Not supplied')`,
    GRK,
  );
  run(
    `INSERT INTO releases SELECT 'rel-b', manifest_revision, recipe_revision, schema_versions_json, coverage_basis, quality_receipt, scope_receipt FROM releases WHERE id = 'rel-p'`,
  );
  db.sqlite.exec(
    `INSERT INTO release_outputs SELECT 'rel-b', output_id FROM release_outputs WHERE release_id = 'rel-p';
     INSERT INTO release_outputs VALUES ('rel-b','evidence:grk-heb'), ('rel-b','jude-link');
     UPDATE release_selection SET current_release_id = 'rel-b' WHERE singleton_id = 1`,
  );
  return {env, db};
}

function sha(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

async function ask(
  env: ReturnType<typeof booksFixture>['env'],
  references: string[],
  sources: string[] | null,
  continuation: string | null = null,
) {
  let calls = 0;
  const answer = (await study(
    env,
    {
      mode: 'passage',
      depth: 'focused',
      references,
      ...(sources ? {sources} : {}),
      ...(continuation ? {continuation} : {}),
    },
    usage => {
      calls = usage.d1Calls;
    },
  )) as Answer;
  return {answer, calls};
}

async function allBatches(
  env: ReturnType<typeof booksFixture>['env'],
  references: string[],
  sources: string[] | null,
) {
  const batches: Answer[] = [];
  let continuation: string | null = null;
  do {
    const {answer}: {answer: Answer} = await ask(
      env,
      references,
      sources,
      continuation,
    );
    batches.push(answer);
    continuation = answer.continuation;
  } while (continuation && batches.length < 20);
  return batches;
}

const notHeld = (answer: Answer) =>
  answer.limitations.filter(l => l.detail.includes('does not hold'));

test('the book list holds both native text and reader links; each is read from its source', async () => {
  const {env, db} = booksFixture();
  assert.deepEqual(
    JSON.parse(
      String(
        db.sqlite
          .prepare(
            `SELECT outputs_json FROM release_index_summary WHERE release_id = 'rel-b' AND source_revision_id = ? AND capability = 'books'`,
          )
          .get(GRK)!.outputs_json,
      ),
    ),
    ['Heb', 'Jude', 'Mat', 'Matt'],
  );
  // Hebrews has native text but no reader record: its native candidate is returned.
  const {answer: hebrews} = await ask(env, ['Heb 1:1-2'], [GRK]);
  assert.deepEqual(
    hebrews.evidence.map(e => [e.span.source_revision_id, e.mapping_status]),
    [
      [GRK, 'native_candidate'],
      [GRK, 'native_candidate'],
    ],
  );
  assert.deepEqual(notHeld(hebrews), []);
  assert.deepEqual(hebrews.delivered_scope.sources, [GRK]);
  // Jude is named only by an explicit link: GRK is read and reports that link's gap.
  const {answer: jude} = await ask(env, ['Jude 1:1'], [GRK]);
  assert.deepEqual(notHeld(jude), []);
  assert.ok(jude.limitations.some(l => l.detail === `${GRK}: Not supplied`));
});

test('a named source without the book gives one limitation, no gaps and no read; a release without lists reads it as before', async () => {
  const {env, db} = booksFixture();
  const {answer, calls} = await ask(env, ['Matt 1:1-3'], [HEB]);
  assert.deepEqual(answer.evidence, []);
  assert.deepEqual(
    answer.limitations.map(l => [l.scope, l.detail]),
    [
      [
        'Matt 1:1-3',
        `${HEB} does not hold Matt; it is not read for this reference`,
      ],
    ],
  );
  assert.deepEqual(answer.delivered_scope.sources, []);
  assert.equal(calls, 1, 'only the current-release read');
  // Without a named source only GRK, which holds Matthew, is read, in the same calls as when
  // it is named (each on its own database, so neither is served from the other's cache).
  const named = await ask(env, ['Matt 1:1-3'], [GRK]);
  const all = await ask(booksFixture().env, ['Matt 1:2'], null);
  const grk = await ask(booksFixture().env, ['Matt 1:2'], [GRK]);
  assert.deepEqual(named.answer.delivered_scope.sources, [GRK]);
  assert.deepEqual(all.answer.delivered_scope.sources, [GRK]);
  assert.deepEqual(all.answer.evidence, grk.answer.evidence);
  assert.equal(all.calls, grk.calls);
  // A release that stores no book lists reads every source for every reference.
  db.sqlite.exec(
    `DELETE FROM release_index_summary WHERE capability = 'books'`,
  );
  const before = (await ask(env, ['Matt 1:1-3'], [HEB])).answer;
  assert.deepEqual(notHeld(before), []);
  assert.equal(
    before.limitations.filter(l => l.detail.startsWith(`${HEB}: `)).length,
    3,
    'one gap per verse',
  );
});

test('a reference no named source holds is passed over; later references continue across batches', async () => {
  const {env} = booksFixture();
  const references = ['Gen 1:1-25', 'Heb 1', 'Heb 2:1-11'];
  for (const sources of [[GRK], [GRK, HEB]]) {
    const batches = await allBatches(env, references, sources);
    assert.ok(batches.length > 1, 'continues');
    assert.equal(batches.at(-1)!.continuation, null, 'the study ends');
    // Every held verse once, in reference order.
    assert.deepEqual(
      batches.flatMap(b => b.evidence.map(e => e.span.segments[0].unit_id)),
      [
        ...(sources.length > 1 ? verses('Gen', 1, 25) : []),
        ...verses('Heb', 1, 14),
        ...verses('Heb', 2, 11),
      ],
    );
    for (const batch of batches)
      assert.deepEqual(
        batch.delivered_scope.sources,
        [...new Set(batch.evidence.map(e => e.span.source_revision_id))].sort(),
      );
    const limits = batches.flatMap(notHeld).map(l => [l.scope, l.detail]);
    assert.deepEqual(limits, [
      [
        'Gen 1:1-25',
        `${GRK} does not hold Gen; it is not read for this reference`,
      ],
      ...(sources.length > 1
        ? [
            [
              'Heb 1',
              `${HEB} does not hold Heb; it is not read for this reference`,
            ],
            [
              'Heb 2:1-11',
              `${HEB} does not hold Heb; it is not read for this reference`,
            ],
          ]
        : []),
    ]);
  }
});
