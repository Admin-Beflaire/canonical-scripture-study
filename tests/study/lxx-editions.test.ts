import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {delimiter} from 'node:path';
import {test} from 'node:test';
import {study} from '../../services/study/src/coordinator.ts';
import type {Batch} from '../../services/study/src/results/batch.ts';
import {localD1} from '../maintenance/d1.ts';
import {MemoryBucket} from './fixture.ts';

interface ProducedEditionFixture {
  revision: string;
  statements: [string, (string | number | null)[]][];
  outputs: string[];
  blobs: Record<string, string>;
}

function selectedFixture() {
  const produced = JSON.parse(
    execFileSync('python3', ['tests/python/lxx_edition_fixture.py'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PYTHONPATH: [
          'services/maintenance/data-preparation/src',
          'packages/shared-python/src',
        ].join(delimiter),
      },
    }),
  ) as ProducedEditionFixture;
  const db = localD1();
  const bucket = new MemoryBucket();
  for (const [sql, values] of produced.statements)
    db.sqlite.prepare(sql).run(...values);
  for (const [key, value] of Object.entries(produced.blobs))
    bucket.objects.set(key, Buffer.from(value, 'base64'));
  db.sqlite
    .prepare(
      'INSERT INTO releases (id, manifest_revision, recipe_revision, schema_versions_json, coverage_basis, quality_receipt, scope_receipt) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      'syn:lxx:release',
      'syn:manifest',
      'syn:recipe',
      JSON.stringify({
        evidence_records: '1',
        native_reference: '1',
        index_manifest: '2',
        reader_scheme_version: 'nrsva/1',
      }),
      'synthetic',
      'syn:quality',
      'syn:scope',
    );
  for (const output of produced.outputs)
    db.sqlite
      .prepare(
        'INSERT INTO release_outputs (release_id, output_id) VALUES (?, ?)',
      )
      .run('syn:lxx:release', output);
  db.sqlite
    .prepare(
      'UPDATE release_selection SET current_release_id = ? WHERE singleton_id = 1',
    )
    .run('syn:lxx:release');
  return {
    env: {
      DATA_DB: db,
      PRIVATE_OBJECTS: bucket,
      MAX_PAGE_BYTES: 65536,
      REQUEST_BYTES: 262144,
      MAX_D1_CALLS: 25,
      MAX_SUBREQUESTS: 40,
    },
    source: produced.revision,
    close: () => db.sqlite.close(),
  };
}

function checkComparison(batch: Batch) {
  const passages = batch.evidence.filter(item => item.kind === 'source_text');
  const first = passages.find(item => item.reader_reference === '2Sam.11.1');
  const second = passages.find(item => item.reader_reference === '2Sam.11.2');
  const shifted = passages.find(item => item.reader_reference === '2Sam.11.4');
  assert.ok(first && second && shifted);
  assert.deepEqual(first.span.text, ['Λόγος']);
  const shared = first.annotations?.find(
    note => note.kind === 'textual_variants',
  );
  assert.ok(shared);
  assert.deepEqual(
    (shared.details.editions as {edition: string}[]).map(item => item.edition),
    ['Rahlfs', 'Swete'],
  );
  assert.deepEqual(second.span.text, ['φωνή']);
  assert.deepEqual(shifted.span.text, ['γραφή']);
  assert.equal(shifted.span.segments[0].unit_id, '2Sam.11.3');
  assert.ok(!passages.some(item => item.reader_reference === '2Sam.11.3'));
  assert.ok(
    batch.limitations.some(note =>
      note.detail.includes('synthetic checked gap'),
    ),
  );
  const variants = second.annotations?.find(
    note => note.kind === 'textual_variants',
  );
  assert.ok(variants);
  const editions = variants.details.editions as {
    edition: string;
    words: {
      form: string;
      native_order: number;
      manuscripts?: unknown[];
      kaige?: unknown[];
    }[];
  }[];
  assert.deepEqual(
    editions.map(e => e.edition),
    ['Rahlfs', 'Lagarde'],
  );
  assert.deepEqual(
    editions[1].words.map(word => [word.form, word.native_order]),
    [
      ['ἀρχή', 1],
      ['ῥῆμα', 2],
    ],
  );
  assert.equal(editions[1].words[0].manuscripts, undefined);
  assert.deepEqual(editions[1].words[1].manuscripts, [
    {id: 'synthetic-ms', evidence: 'synthetic scan check'},
  ]);
  assert.deepEqual(editions[0].words[0].kaige, [
    {status: 'operative', basis: 'synthetic operative range'},
  ]);

  const onlyGreek = shifted.annotations?.find(
    note => note.kind === 'textual_variants',
  );
  assert.ok(onlyGreek);
  assert.deepEqual(
    (onlyGreek.details.editions as typeof editions).map(item => [
      item.edition,
      item.words[0].kaige,
    ]),
    [['Rahlfs', [{status: 'operative', basis: 'synthetic operative range'}]]],
  );
}

test('Study keeps printed editions, native word order and kaige evidence through preparation', async t => {
  const {env, source, close} = selectedFixture();
  t.after(close);
  const batch = (await study(env, {
    mode: 'comparison',
    depth: 'focused',
    sources: [source],
    references: ['2 Sam 11:1-4'],
  })) as Batch;
  checkComparison(batch);

  const lookup = (await study(env, {
    mode: 'word_study',
    sources: [source],
    search_leads: [{lookup: 'word', key: 'ῥῆμα'}],
  })) as Batch;
  const hit = lookup.evidence.find(item => item.kind === 'search_hit')?.hit;
  assert.equal(hit?.form, 'ῥῆμα');
  assert.equal(hit?.edition?.edition, 'Lagarde');
  assert.equal(hit?.edition?.recension, 'Lucianic');
  assert.equal(hit?.edition?.native_ref, '2Kgdms.11.8');
  assert.deepEqual(hit?.edition?.coverage, [
    {state: 'checked', first: '2Kgdms.11.8', last: '2Kgdms.11.8'},
  ]);
  assert.equal(hit?.edition?.evidence, 'synthetic:l:2Kgdms:2');
});
