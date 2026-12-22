import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {sha256, suppliedKey} from '../src/common/keys.ts';
import {adapter} from '../sources/character-study/adapter.ts';
import {ADMISSION, instance} from './harness.ts';

const id = 'character-study';
const encoder = new TextEncoder();
const reference = encoder.encode(
  JSON.stringify({
    reference_format: 'character-reference/1',
    name: "God's Character",
    version: '0.3',
    governing_principle: 'Test concluded interpretations for consistency.',
    interpretive_significance: Array.from(
      {length: 17},
      (_, i) => `Interpretation principle ${i + 1}`,
    ),
    statement: {
      statement_format: 'character-statement/1',
      status: 'approved',
      owner_approval_ref: 'synthetic approval',
      scripture_basis: ['Gen 1:1', '1 Cor 8:6'],
      wording: [
        'First attribute.',
        ...Array.from({length: 16}, (_, i) => [
          `## Attribute ${i + 2}`,
          'Statement wording.',
        ]).flat(),
      ],
    },
  }),
);
const study = encoder.encode(
  [
    '---',
    'slug: "gods-character"',
    'draft: false',
    '---',
    '',
    '## What Is God Really Like?',
    'Introduction.',
    ...Array.from({length: 17}, (_, i) => [
      `## ${i + 1}. Attribute ${i + 1}`,
      '> **Genesis 1:1**',
      '> “RESTRICTED SENTINEL.”',
      'Exposition (John 14:16–17, 26; 15:26).',
    ]).flat(),
    '## Summary',
    'Summary.',
  ].join('\n'),
);
const files = new Map([
  ['character-reference.json', reference],
  ['gods-character.en.md', study],
]);

test('character study uses pinned supplied inputs and indexed distinct articles', async () => {
  const t = instance();
  const pins = [...files].map(([name, bytes]) => ({
    name,
    sha256: sha256(bytes),
  }));
  await t.step('register', id, {
    admission: ADMISSION,
    valuable: true,
    reason: 'Owner-approved supplied material',
    version: '0.3',
    pins,
  });
  for (const [name, bytes] of files)
    t.maintenance.objects.set(suppliedKey(id, name), bytes);
  t.maintenance.objects.set(
    suppliedKey(id, 'character-reference.json'),
    encoder.encode('wrong input'),
  );
  await assert.rejects(t.step('acquire', id), /approved pin/);
  t.maintenance.objects.set(
    suppliedKey(id, 'character-reference.json'),
    reference,
  );
  for (const op of ['acquire', 'prepare', 'check', 'index'] as const)
    await t.step(op, id);

  const read = (part: string) =>
    new TextDecoder()
      .decode(t.evidence.objects.get(`art/${id}/${part}.ndjson`)!)
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
  const [concise] = read('reference');
  assert.equal(concise.id, 'character:reference');
  assert.match(concise.b, /Test concluded interpretations/);
  for (let i = 1; i <= 17; i++) {
    assert.ok(concise.b.includes(`Interpretation principle ${i}`));
    assert.ok(concise.b.includes(`[[character:study/${i}]]`));
  }
  assert.equal(concise.refs.length, 2);
  const articles = read('study');
  assert.equal(articles.length, 20);
  assert.equal(articles[0].id, 'character:study');
  assert.equal(articles[1].id, 'character:study/introduction');
  assert.equal(articles.at(-1).id, 'character:study/summary');
  for (let i = 1; i <= 17; i++) {
    const article = articles[i + 1];
    assert.equal(article.id, `character:study/${i}`);
    assert.ok(article.b.includes('**Genesis 1:1**'));
    assert.ok(!article.b.includes('RESTRICTED SENTINEL'));
    assert.deepEqual(
      article.refs.map((r: {n: unknown}) => r.n),
      ['Gen.1.1', ['John.14.16', 'John.14.17'], 'John.14.26', 'John.15.26'],
    );
  }
  const lookup = (key: string) =>
    t.saids.db.prepare(LOOKUPS.L5).all(JSON.stringify([id]), JSON.stringify([key]), 0);
  assert.equal(lookup('character:reference').length, 1);
  assert.equal(lookup('character:study/17').length, 1);
  const elements = adapter.read(files);
  const mapped = adapter.map(elements);
  const stored = new Map(
    mapped.map(row => [row.key, row.records.map(r => r.record)]),
  );
  assert.deepEqual(adapter.check(elements, stored), []);
  stored.get(`art/${id}/reference.ndjson`)![0].b = 'changed';
  assert.ok(adapter.check(elements, stored).length);
  const malformed = new Map(files);
  malformed.set(
    'gods-character.en.md',
    encoder.encode(new TextDecoder().decode(study).replace('> “', '> ')),
  );
  assert.throws(() => adapter.read(malformed), /quotation layout/);
});
