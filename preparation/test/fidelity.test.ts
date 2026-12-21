import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRecords, serializeRecord} from '@css/contracts/src/data/index.ts';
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

test('transitioned aid and relation checks reject changed values, missing fields and reordered records', async t => {
  const cases: {
    id: string;
    changed: string;
    missing: string;
    change: (record: Rec) => void;
  }[] = [
    {
      id: 'tbesh',
      changed: 'k',
      missing: 'h',
      change: r => {
        r.k = ['strong:H9999'];
      },
    },
    {
      id: 'tbesg',
      changed: 'k',
      missing: 'h',
      change: r => {
        r.k = ['strong:G9999'];
      },
    },
    {
      id: 'uw-tn',
      changed: 'p',
      missing: 'b',
      change: r => {
        r.p = [{s: 'Genesis 2:1', n: 'Gen.2.1'}];
      },
    },
    {
      id: 'openbible-xrefs',
      changed: 'a',
      missing: 'by',
      change: r => {
        [r.a, r.b] = [r.b, r.a];
      },
    },
  ];
  for (const {id, changed, missing, change} of cases)
    await t.test(id, async () => {
      const run = instance();
      if (id === 'tbesg') {
        const url = MODULES.get(id)!.source.inputs[0].url!;
        // Keep the two fixture articles in one part so record order is exercised.
        const contents = text
          .decode(fixture('tbesg-excerpt.txt'))
          .replace(/G3056/g, 'G0756');
        run.web.routes.set(url, () => new Response(contents));
      }
      await run.step('register', id, {admission: ADMISSION});
      await run.step('acquire', id, firstInput(id));
      await run.step('prepare', id);
      await run.step('check', id);
      const [key, bytes] = [...run.evidence.objects].find(
        ([, bytes]) => readRecords(bytes).length > 1,
      )!;
      for (const [field, mutate] of [
        [changed, (rows: Rec[]) => change(rows[0])],
        [
          missing,
          (rows: Rec[]) => {
            delete rows[0][missing];
          },
        ],
        [
          'id',
          (rows: Rec[]) => {
            [rows[0], rows[1]] = [rows[1], rows[0]];
          },
        ],
      ] as const) {
        const rows = readRecords(bytes).map(line => line.record);
        mutate(rows);
        run.evidence.objects.set(
          key,
          utf8.encode(rows.map(r => JSON.stringify(r) + '\n').join('')),
        );
        await assert.rejects(
          run.step('check', id, {force: true}),
          failedCheck(field + ':'),
        );
      }
    });
});

test('check keeps transient and genuine failure causes and only records genuine failure', async () => {
  const t = await ready();
  let puts = 0;
  let withdrawals = 0;
  const put = t.maintenance.put;
  const write = t.ctx.text.write;
  t.maintenance.put = async (...args) => {
    puts++;
    await put(...args);
  };
  t.ctx.text.write = async (...args) => {
    withdrawals++;
    await write(...args);
  };
  const get = t.ctx.evidence.get;
  const transient = new OpError('provider', 'injected read interruption');
  t.ctx.evidence.get = async () => {
    throw transient;
  };
  await assert.rejects(t.step('check', 'tahot'), error => error === transient);
  assert.equal(puts, 0);
  assert.equal(t.manifest('tahot')!.acceptance, null);

  t.ctx.evidence.get = get;
  const key = 'text/tahot/Gen.1.ndjson';
  const original = text.decode(t.evidence.objects.get(key)!);
  t.evidence.objects.set(
    key,
    utf8.encode(original.replace('"Gen.1.1"', '"Gen.1.99"')),
  );
  t.maintenance.failPut(1);
  await assert.rejects(t.step('check', 'tahot'), failedCheck('r:'));
  assert.equal(t.manifest('tahot')!.acceptance, null);
  await assert.rejects(t.step('check', 'tahot'), failedCheck('r:'));
  assert.equal(puts, 2);
  assert.equal(withdrawals, 0);
  assert.equal((t.manifest('tahot')!.acceptance as Rec).result, 'failed');
});

test('index reports address failures from its normal build traversal', async () => {
  const t = await ready();
  await t.step('check', 'tahot');
  t.evidence.objects.set('text/tahot/Gen.1.ndjson', utf8.encode('{}\n'));
  await assert.rejects(t.step('index', 'tahot'), {
    code: 'address',
    message: 'Invalid text anchor',
  });
  assert.equal(t.present('tahot'), false);
});

test('a newly recognised witness declaration withdraws an equal evidence set on the same basis', async () => {
  const tagnt = MODULES.get('tagnt')!;
  const modules = new Map(MODULES).set('tagnt', {
    ...tagnt,
    adapter: {
      ...tagnt.adapter,
      read(inputs, inventory) {
        const elements = tagnt.adapter.read(inputs, inventory);
        inventory?.delete('GA99');
        return elements;
      },
    },
  });
  const t = instance(modules);
  t.web.routes.set(
    tagnt.source.inputs[0].url!,
    () =>
      new Response(greekInput('NA28=Edition; GA99=Declared zero', ['NA28'])),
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
  for (const op of ['prepare', 'check', 'index'] as const)
    await t.step(op, 'tagnt');
  const held = t.manifest('tagnt')!;
  const key = 'text/tagnt/John.1.ndjson';
  const before = t.evidence.objects.get(key)!;
  modules.set('tagnt', tagnt);
  assert.deepEqual(await t.step('prepare', 'tagnt'), {changed: true});
  assert.equal(t.evidence.objects.get(key), before);
  assert.deepEqual(t.manifest('tagnt')!.basis, held.basis);
  assert.equal(t.manifest('tagnt')!.acceptance, null);
  assert.equal(t.present('tagnt'), false);
  await t.step('check', 'tagnt');
  await t.step('index', 'tagnt');
  assert.equal(t.present('tagnt'), true);
  assert.ok(Object.hasOwn((t.manifest('tagnt')!.cite as Rec).w as Rec, 'GA99'));
});

const columns = (...filled: string[]) =>
  [...filled, ...Array<string>(17 - filled.length).fill('')].join('\t');

test('TAHOT preserves full word references, significant-variant notes and the non-gloss tag structure', () => {
  const ref = 'Gen.1.2(1.3)#0501=Q(K)';
  const raw =
    '{H0123#2=אָב=parent»Name|Other@@Gen.1.1-Rev}+ / H9014=־=link\\H0124=אָב=son»son:9_youngAnimal) / H0128=אָב=[Obj.] / ';
  const input = [
    columns('# Gen.1.2 (Heb: 1.3)'),
    columns('#_Significant variant', 'first', '', 'second'),
    TAHOT_HEADER,
    columns(
      ref,
      '',
      'ab',
      'omitted translation',
      'H0123',
      'N',
      'meaning variation',
      '',
      '',
      '',
      '',
      raw,
    ),
  ];
  const read = (lines: string[]) =>
    tahot.adapter.read(new Map([['test', utf8.encode(lines.join('\n'))]]));
  const rows = read(input);
  const [chapter] = tahot.adapter.map(rows);
  const verse = chapter.records[0].record;
  assert.equal(verse.r, 'Gen.1.3');
  assert.deepEqual(
    verse.n,
    ['first', 'second'].map(b => ({t: 'src', b, by: 'STEP'})),
  );
  const [word] = verse.w as Rec[];
  assert.equal(word.ref, ref);
  assert.equal(
    word.tags,
    '{H0123#2=אָב=Name|Other@@Gen.1.1-Rev}+ / H9014=־=link\\H0124=אָב= / H0128=אָב=[Obj.] / ',
  );
  assert.ok(!('t' in word) && !('g' in word));
  const stored = JSON.parse(serializeRecord('verse', verse));
  stored.n.reverse();
  const checked = new Map([[chapter.key, [stored]]]);
  assert.ok(
    tahot.adapter
      .check(rows, checked)
      .some(failure => failure.detail.startsWith('n:')),
  );
  assert.throws(
    () =>
      tahot.adapter.map(
        read(input.map(line => line.replace('[Obj.]', 'unknown@shape'))),
      ),
    {code: 'spec'},
  );
  assert.throws(
    () =>
      read([
        TAHOT_HEADER,
        columns('# Gen.1.2'),
        columns('#_Significant variant', 'ambiguous'),
        columns('Gen.1.2#01=L', 'one'),
        columns('Gen.1.2(1.3)#01=L', 'two'),
      ]),
    {code: 'spec', message: 'Significant variant has no unique native verse'},
  );
});

test('TAGNT direct check requires explicit membership even for the full inventory', async () => {
  const tagnt = MODULES.get('tagnt')!;
  const inventory = new Set<string>();
  const input = greekInput('NA28=Edition', ['NA28']);
  const rows = tagnt.adapter.read(
    new Map([['test', utf8.encode(input)]]),
    inventory,
  );
  const [chapter] = tagnt.adapter.map(rows);
  const verse = JSON.parse(serializeRecord('verse', chapter.records[0].record));
  delete verse.w[0].w;
  const items = tagnt.adapter.check(rows, new Map([[chapter.key, [verse]]]), {
    witnesses: {NA28: 'Edition'},
  });
  assert.ok(items.some(item => item.detail.startsWith('w:')));
});
