import {TAGNT_HEADER} from '../src/readers/step-tagged.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS, readRecords} from '@css/contracts/src/data/index.ts';
import {EDITIONS} from '../sources/tagnt/adapter.ts';
import source from '../sources/tagnt/source.json' with {type: 'json'};
import {ADMISSION, firstInput, instance} from './harness.ts';

test('TAGNT preparation indexes the eight editions and additional witnesses through passage membership and compact positions', async () => {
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
    () =>
      new Response(
        [
          'Editions\tNA28=Nestle-Aland; GA99=Declared zero',
          TAGNT_HEADER,
          ...rows,
        ].join('\n'),
      ),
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
  assert.deepEqual(JSON.parse(String(hit.p)), [
    [
      'John.1',
      [
        ['1', 0],
        ['1', 1],
        ['1', 2],
        ['1', 3],
      ],
    ],
  ]);
  assert.ok(!('c' in hit) && !('cw' in hit));
  const [line] = readRecords(
    t.evidence.objects.get('text/tagnt/John.1.ndjson')!,
  );
  const words = line.record.w as {w: string[]}[];
  assert.deepEqual(
    words.map(word => word.w),
    [EDITIONS, ['04', 'NA28'], ['KJV'], ['NIV', 'TR']],
  );
  const [catalogue] = t.text.db.prepare(LOOKUPS.L1).all('["tagnt"]');
  assert.ok(JSON.parse(String(catalogue.cite)).w.GA99);
  assert.ok(words.every(word => !word.w.includes('GA99')));
});
