import {TAHOT_HEADER} from '../src/readers/step-tagged.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {MODULES} from '../src/modules.ts';
import {OpError} from '../src/errors.ts';
import {ADMISSION, firstInput, instance} from './harness.ts';

const input = (refs: string[]) =>
  [
    TAHOT_HEADER,
    ...refs.map(ref =>
      [ref, 'synthetic', ...Array<string>(15).fill('')].join('\t'),
    ),
  ].join('\n');
const mapKey = 'backup/schemes/heb-mt/map.ndjson';
const scheme = {
  scheme: 'heb-mt',
  name: 'Hebrew',
  basis: 'STEP',
  tok: 'step-heb',
  from: 'tahot',
};

async function acquired(refs: string[]) {
  const t = instance();
  const url = MODULES.get('tahot')!.source.inputs[0].url!;
  t.web.routes.set(url, () => new Response(input(refs)));
  await t.step('register', 'tahot', {admission: ADMISSION});
  await t.step('acquire', 'tahot', firstInput('tahot'));
  return t;
}

test('native-only Psalm headings preserve all words and split spans; stale map is repaired', async () => {
  const t = await acquired([
    'Psa.1.0(1.1)#01=L',
    'Psa.1.1#02=L',
    'Psa.2.0#01=L',
    'Psa.3.0(3.1)#01=L',
    'Psa.3.1(3.2)#01=L',
  ]);
  t.maintenance.objects.set(
    mapKey,
    new TextEncoder().encode(
      JSON.stringify({
        n: 'Ps.1.1',
        i: 1,
        nw: [0, 1],
        r: 'Ps.1.0',
        by: 'STEP',
      }) + '\n',
    ),
  );
  await t.step('scheme', undefined, scheme);
  const map = new TextDecoder()
    .decode(t.maintenance.objects.get(mapKey)!)
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  assert.deepEqual(
    map.filter(line => line.n === 'Ps.1.1'),
    [
      {n: 'Ps.1.1', i: 1, nw: [0, 1], r: null, by: 'STEP'},
      {n: 'Ps.1.1', i: 2, nw: [1, 2], r: 'Ps.1.1', by: 'STEP'},
    ],
  );
  assert.ok(map.some(line => line.n === 'Ps.2.0' && line.r === null));
  assert.ok(map.some(line => line.n === 'Ps.3.1' && line.r === 'Ps.3.0'));
  await t.step('prepare', 'tahot');
  await t.step('check', 'tahot');
  await t.step('index', 'tahot');
  assert.ok(t.present('tahot'));
  const native = t.text.db
    .prepare(LOOKUPS.L3)
    .all('["tahot"]', '["Ps.1"]', 'heb-mt');
  const reader = t.text.db.prepare(LOOKUPS.L2).all('["tahot"]', '["Ps.1"]');
  const n = JSON.parse(String(native[0].v)).v[0];
  const r = JSON.parse(String(reader[0].v)).v[0];
  assert.deepEqual(n[4], [['Ps.1.1', 1, 2]]);
  assert.deepEqual(r[1][0].slice(-2), [1, 2]);
  const stored = JSON.parse(
    new TextDecoder()
      .decode(t.evidence.objects.get('text/tahot/Ps.1.ndjson')!)
      .trim(),
  );
  assert.equal(stored.w.length, 2);
});

test('scheme rejects an arbitrary invalid reader label imported from source', async () => {
  const t = await acquired(['Gen.1.999(1.1)#01=L']);
  await assert.rejects(
    t.step('scheme', undefined, scheme),
    (e: OpError) => e.code === 'division' && e.items[0].detail === 'Gen.1.999',
  );
  assert.equal(t.maintenance.objects.has(mapKey), false);
});
