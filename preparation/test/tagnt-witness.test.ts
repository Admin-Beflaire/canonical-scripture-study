import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS, witnessPositions} from '@css/contracts/src/data/index.ts';
import {EDITIONS} from '../sources/tagnt/adapter.ts';
import source from '../sources/tagnt/source.json' with {type: 'json'};
import {ADMISSION, firstInput, instance} from './harness.ts';

test('TAGNT preparation indexes the eight editions and additional witnesses with exact counts and positions', async () => {
  const t = instance();
  const rows = [EDITIONS.join('+'), '04+NA28', 'KJV', 'NIV+TR«4'].map(
    (w, i) => {
      const cells = Array<string>(16).fill('');
      cells[0] = 'synthetic (translit)';
      cells[2] = 'G1234=N-ASF';
      cells[4] = w;
      return [`Jhn.1.1#0${i + 1}=NKO`, ...cells].join('\t');
    },
  );
  t.web.routes.set(
    source.inputs[0].url,
    () => new Response(['Word & Type', ...rows].join('\n')),
  );
  await t.step('register', 'tagnt', {admission: ADMISSION});
  await t.step('acquire', 'tagnt', firstInput('tagnt'));
  await t.step('scheme', undefined, {
    scheme: 'grk-na',
    name: 'Greek',
    basis: 'STEP',
    tok: 'step-grk',
    from: 'tagnt',
  });
  await t.step('prepare', 'tagnt');
  await t.step('check', 'tagnt');
  await t.step('index', 'tagnt');
  const hits = t.text.db
    .prepare(LOOKUPS.L7)
    .all('["tagnt"]', 'l:strong:G1234', 0);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  assert.equal(hit.c, 4);
  const counts = JSON.parse(String(hit.cw));
  const groups = JSON.parse(String(hit.p));
  const expected: Record<string, number[]> = {
    NA28: [0, 1],
    TR: [0, 3],
    '04': [1],
    KJV: [2],
    NIV: [3],
  };
  const declared = Object.keys(source.cite.w);
  for (const w of declared) {
    const positions = expected[w] ?? (EDITIONS.includes(w) ? [0] : []);
    assert.equal(counts[w], positions.length, w);
    assert.deepEqual(
      witnessPositions(groups, w, declared).flatMap(([, list]) =>
        list.map(p => p[1]),
      ),
      positions,
      w,
    );
  }
  assert.equal(groups[0][1].length, 4);
});
