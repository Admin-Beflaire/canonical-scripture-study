import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LOOKUPS, readRecords} from '@css/contracts/src/data/index.ts';
import {clearGeneratedEvidence} from '../src/clean-rebuild.ts';
import {manifestKey, recordsKey, text, utf8} from '../src/common/keys.ts';
import {MODULES} from '../src/modules.ts';
import {ADMISSION, firstInput, instance} from './harness.ts';

const tagnt = 'tagnt';
const aid = 'tbesh';
const chapter = 'text/tagnt/John.1.ndjson';

async function accepted() {
  const t = instance();
  for (const id of [tagnt, aid]) {
    await t.step('register', id, {
      admission: ADMISSION,
      valuable: true,
      reason: 'Fixture',
    });
    await t.step('acquire', id, firstInput(id));
    if (id === tagnt)
      await t.step('scheme', undefined, {
        scheme: 'grk-na',
        name: 'Greek',
        basis: 'Fixture',
        tok: 'step-grk',
        from: tagnt,
      });
    await t.step('prepare', id);
    if (id === tagnt) {
      const first = readRecords(t.evidence.objects.get(chapter)!)[0].record;
      await t.step('record', id, {
        file: 'corrections',
        lines: [
          {
            at: 'John.1.1.0',
            field: 't',
            reads: (first.w as {t: string}[])[0].t,
            proposes: 'synthetic',
            note: 'Retained test correction.',
            by: 'CSS-AI',
          },
        ],
      });
      await t.step('prepare', id);
    }
    await t.step('check', id);
    await t.step('index', id);
    const held = t.manifest(id)!;
    const spec = String(held.spec).replace('/spec.md@', '@');
    const cite =
      id === tagnt
        ? {...(held.cite as object), c: 'Obsolete citation.'}
        : held.cite;
    t.maintenance.objects.set(
      manifestKey(id),
      utf8(
        JSON.stringify({
          ...held,
          cite,
          spec,
          accepted: {...(held.accepted as object), spec},
        }),
      ),
    );
  }
  return t;
}

test('migration-only withdrawal cannot authorize an old passed source', async () => {
  const t = await accepted();
  const old = t.manifest(tagnt)!;
  // Model catalogue withdrawal with R2 acceptance and evidence still held.
  t.text.db.exec('DELETE FROM source');
  for (const force of [false, true])
    await assert.rejects(t.step('index', tagnt, {force}), {code: 'check'});
  assert.equal(t.present(tagnt), false);
  assert.deepEqual(t.manifest(tagnt), old);
  await assert.rejects(t.step('check', tagnt), {code: 'check'});
  assert.equal(t.manifest(tagnt)!.acceptance, null);
  assert.deepEqual(t.manifest(tagnt)!.accepted, old.accepted);
});

test('clean rebuild withdraws and clears all current acceptance before deleting, and reissues safely', async () => {
  const t = await accepted();
  const held = new Map([tagnt, aid].map(id => [id, t.manifest(id)!]));
  const retained = new Map(
    [...t.maintenance.objects].filter(
      ([key]) => !key.endsWith('/manifest.json'),
    ),
  );
  const section = utf8('retained map projection');
  t.evidence.objects.set('schemes/fixture/Gen.ndjson', section);
  t.evidence.objects.set(
    'rel/orphan/p0001.ndjson',
    utf8('generated relation shard'),
  );
  const before = [...t.evidence.objects.keys()];

  t.maintenance.failPut(2);
  await assert.rejects(clearGeneratedEvidence(t.ctx), /interrupted/);
  assert.equal(t.present(tagnt), false);
  assert.equal(t.present(aid, t.saids.db), false);
  assert.deepEqual([...t.evidence.objects.keys()], before);

  const remove = t.evidence.delete;
  t.evidence.delete = async key => {
    for (const id of [tagnt, aid]) {
      assert.equal(t.manifest(id)!.acceptance, null);
      assert.equal(t.manifest(id)!.indexed, null);
    }
    if (key.startsWith('art/'))
      throw new Error('injected shard deletion failure');
    return remove(key);
  };
  await assert.rejects(
    clearGeneratedEvidence(t.ctx),
    /injected shard deletion/,
  );
  assert.ok(!t.evidence.objects.has(chapter));
  t.evidence.delete = remove;
  await clearGeneratedEvidence(t.ctx);
  await clearGeneratedEvidence(t.ctx);
  assert.ok(
    [...t.evidence.objects.keys()].every(key => key.startsWith('schemes/')),
  );
  assert.equal(t.evidence.objects.get('schemes/fixture/Gen.ndjson'), section);
  for (const [key, bytes] of retained)
    assert.equal(t.maintenance.objects.get(key), bytes);
  for (const [id, old] of held) {
    const current = t.manifest(id)!;
    for (const field of [
      'no',
      'inputs',
      'basis',
      'rights',
      'accepted',
      'removed',
    ])
      assert.deepEqual(current[field], old[field], field);
    await assert.rejects(t.step('index', id), {code: 'check'});
  }

  await t.step('prepare', tagnt);
  await assert.rejects(t.step('index', tagnt), {code: 'check'});
  await t.step('check', tagnt);
  await t.step('index', tagnt);
  assert.ok(t.present(tagnt));
  const [catalogue] = t.text.db.prepare(LOOKUPS.L1).all('["tagnt"]');
  assert.equal(
    JSON.parse(String(catalogue.cite)).c,
    MODULES.get(tagnt)!.source.cite.c,
  );
  assert.match(
    text(t.evidence.objects.get(chapter)!),
    /Retained test correction/,
  );
  assert.equal(
    t.maintenance.objects.get(recordsKey(tagnt, 'corrections')),
    retained.get(recordsKey(tagnt, 'corrections')),
  );
  await t.step('prepare', aid);
  await t.step('check', aid);
  await t.step('index', aid);
  assert.ok(t.present(aid, t.saids.db));
});
