import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords} from '@css/contracts/src/data/index.ts';
import type {SourceModule, Rec} from '../src/context.ts';
import {MODULES} from '../src/modules.ts';
import {OpError} from '../src/errors.ts';
import {
  readTagged,
  TAGNT_HEADER,
  TAHOT_HEADER,
} from '../src/readers/step-tagged.ts';
import {ADMISSION, firstInput, fixture, instance} from './harness.ts';

const tahot = MODULES.get('tahot')!;
const tahotScheme = {
  scheme: 'heb-mt',
  name: 'Hebrew',
  basis: 'STEP',
  tok: 'step-heb',
  from: 'tahot',
};
const utf8 = new TextEncoder();
const text = new TextDecoder();

async function ready(t = instance()) {
  await t.step('register', 'tahot', {admission: ADMISSION});
  await t.step('acquire', 'tahot', firstInput('tahot'));
  await t.step('scheme', undefined, tahotScheme);
  await t.step('prepare', 'tahot');
  return t;
}

const failedCheck = (detail: string) => (error: unknown) =>
  error instanceof OpError &&
  error.code === 'check' &&
  error.items.some(item => item.detail.startsWith(detail));

test('direct check rejects a mapper that consistently drops supplied analysis', async () => {
  const broken: SourceModule = {
    ...tahot,
    adapter: {
      ...tahot.adapter,
      map(elements) {
        const result = tahot.adapter.map(elements);
        delete (result[0].records[0].record.w as Rec[])[0].lem;
        return result;
      },
    },
  };
  const t = await ready(instance(new Map(MODULES).set('tahot', broken)));
  await assert.rejects(t.step('check', 'tahot'), failedCheck('lem:'));
  assert.equal((t.manifest('tahot')!.acceptance as Rec).result, 'failed');
  assert.equal(t.present('tahot'), false);
});

test('direct check rejects extra objects, reordered records and unrecorded attachments', async () => {
  const t = await ready();
  await t.step('check', 'tahot');
  const chapter = [...t.evidence.objects].find(
    ([name, bytes]) =>
      name.startsWith('text/') && readRecords(bytes).length > 1,
  )!;
  const [chapterKey, original] = chapter;
  const rows = text.decode(original).trimEnd().split('\n');
  t.evidence.objects.set(
    chapterKey,
    utf8.encode(`${[rows[1], rows[0], ...rows.slice(2)].join('\n')}\n`),
  );
  await assert.rejects(
    t.step('check', 'tahot', {force: true}),
    failedCheck('r:'),
  );
  t.evidence.objects.set(chapterKey, original);
  t.evidence.objects.set('text/tahot/Gen.333.ndjson', original);
  await assert.rejects(t.step('check', 'tahot'), failedCheck('Stored object'));
  t.evidence.objects.delete('text/tahot/Gen.333.ndjson');
  const first = JSON.parse(rows[0]);
  first.n = [{t: 'cor', c: 'unrecorded'}];
  t.evidence.objects.set(
    chapterKey,
    utf8.encode([JSON.stringify(first), ...rows.slice(1), ''].join('\n')),
  );
  await assert.rejects(
    t.step('check', 'tahot'),
    failedCheck('Unexpected stored fields'),
  );
});

test('direct check refuses duplicate JSON fields before parsing can collapse them', async () => {
  const t = await ready();
  const key = 'text/tahot/Gen.1.ndjson';
  const duplicate = text
    .decode(t.evidence.objects.get(key)!)
    .replace(/"r":"([^"]+)"/, '"r":"$1","r":"$1"');
  t.evidence.objects.set(key, utf8.encode(duplicate));
  await assert.rejects(t.step('check', 'tahot'), /duplicate fields/);
});

test('equal evidence keeps the held recipe until forced verification but a new pin invalidates it', async () => {
  const t = await ready();
  await t.step('check', 'tahot');
  await t.step('index', 'tahot');
  const old = t.manifest('tahot')!;
  t.ctx.commit = 'b'.repeat(40);
  await t.step('prepare', 'tahot');
  assert.equal(t.manifest('tahot')!.spec, old.spec);
  await t.step('check', 'tahot', {force: true});
  const accepted = t.manifest('tahot')!.accepted as Rec;
  assert.equal(accepted.by, t.ctx.commit);
  assert.equal(accepted.spec, old.spec);
  await t.step('index', 'tahot');

  const url = tahot.source.inputs[0].url!;
  t.nextDay();
  t.ctx.cutoff = '2026-12-19T00:00:00Z';
  t.web.routes.set(
    url,
    () => new Response(text.decode(fixture('tahot-excerpt.txt')) + '\n'),
  );
  await t.step('acquire', 'tahot', {...firstInput('tahot'), fresh: true});
  assert.deepEqual(t.manifest('tahot')!.basis, old.basis);
  const evidence = t.evidence.objects.get('text/tahot/Gen.1.ndjson');
  await t.step('prepare', 'tahot');
  assert.equal(t.evidence.objects.get('text/tahot/Gen.1.ndjson'), evidence);
  assert.equal(t.manifest('tahot')!.acceptance, null);
  assert.equal(t.present('tahot'), false);
  assert.notDeepEqual(t.manifest('tahot')!.basis, old.basis);
  await t.step('prepare', 'tahot');
  assert.equal(t.manifest('tahot')!.acceptance, null);
  await t.step('check', 'tahot', {force: true});
  assert.ok(String(t.manifest('tahot')!.spec).endsWith(t.ctx.commit));
});

test('forced index withdraws before build and reuses passed source acceptance on replay', async () => {
  const t = await ready();
  await t.step('check', 'tahot');
  await t.step('index', 'tahot');
  const acceptance = t.manifest('tahot')!.acceptance;
  const get = t.ctx.evidence.get;
  t.ctx.evidence.get = async () => {
    assert.equal(t.present('tahot'), false);
    assert.deepEqual(t.manifest('tahot')!.acceptance, acceptance);
    throw new OpError('provider', 'interrupted before build');
  };
  await assert.rejects(t.step('index', 'tahot', {force: true}), /interrupted/);
  assert.equal(t.present('tahot'), false);
  assert.equal(t.manifest('tahot')!.indexed, null);
  t.ctx.evidence.get = get;
  await t.step('index', 'tahot', {force: true});
  assert.equal(t.present('tahot'), true);
  assert.deepEqual(t.manifest('tahot')!.acceptance, acceptance);
});

test('tagged reader rejects unexpected header columns, arbitrary comments and duplicate rows', () => {
  const row = ['Gen.1.1#01=L', 'synthetic', ...Array<string>(15).fill('')].join(
    '\t',
  );
  for (const lines of [
    [TAHOT_HEADER + '\tnew', row],
    [TAHOT_HEADER, '# unexpected publishable data', row],
    [TAHOT_HEADER, row, row],
    [
      TAHOT_HEADER,
      ['#_Significant variant', ...Array<string>(15).fill(''), 'unknown'].join(
        '\t',
      ),
      row,
    ],
  ])
    assert.throws(
      () =>
        readTagged('synthetic', utf8.encode(lines.join('\n')), TAHOT_HEADER),
      OpError,
    );
});

function greekInput(names: string, rows: string[]) {
  return [
    'Editions\t' + names,
    TAGNT_HEADER,
    ...rows.map((member, n) => {
      const cells = Array<string>(16).fill('');
      cells[0] = 'synthetic (translit)';
      cells[2] = 'G1234=N-ASF';
      cells[4] = member;
      return [`Jhn.1.1#0${n + 1}=NKO`, ...cells].join('\t');
    }),
  ].join('\n');
}

test('held witness inventory survives registration and is verified against the held basis', async () => {
  const tagnt = MODULES.get('tagnt')!;
  const t = instance();
  const url = tagnt.source.inputs[0].url!;
  t.web.routes.set(
    url,
    () =>
      new Response(
        greekInput('NA28=Edition; GA99=Declared zero', ['NA28', 'GA88*']),
      ),
  );
  await t.step('register', 'tagnt', {admission: ADMISSION});
  await t.step('acquire', 'tagnt', firstInput('tagnt'));
  await t.step('prepare', 'tagnt');
  await t.step('check', 'tagnt');
  const inventory = {
    NA28: tagnt.source.cite.w!.NA28,
    'GA88*': 'Unresolved witness (GA88*)',
    GA99: 'Unresolved witness (GA99)',
  };
  assert.deepEqual((t.manifest('tagnt')!.cite as Rec).w, inventory);
  t.web.routes.set(
    url,
    () =>
      new Response(
        greekInput('NA28=Edition; GA98=Different declaration', [
          'NA28',
          'GA88*',
        ]),
      ),
  );
  t.nextDay();
  t.ctx.cutoff = '2026-12-19T00:00:00Z';
  await t.step('register', 'tagnt');
  await t.step('acquire', 'tagnt', {...firstInput('tagnt'), fresh: true});
  await t.step('check', 'tagnt', {force: true});
  assert.deepEqual((t.manifest('tagnt')!.cite as Rec).w, inventory);

  // An incorrectly omitted qualification asserts that the zero-member witness also attests.
  const object = 'text/tagnt/John.1.ndjson';
  const verse = readRecords(t.evidence.objects.get(object)!)[0].record;
  delete (verse.w as Rec[])[0].w;
  t.evidence.objects.set(object, utf8.encode(`${JSON.stringify(verse)}\n`));
  await assert.rejects(
    t.step('check', 'tagnt', {force: true}),
    failedCheck('w:'),
  );
  await t.step('prepare', 'tagnt');
  await t.step('check', 'tagnt');
  assert.deepEqual(
    Object.keys((t.manifest('tagnt')!.cite as Rec).w as Rec).sort(),
    ['GA88*', 'GA98', 'NA28'],
  );
});
