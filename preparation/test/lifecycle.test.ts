import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS, readRecords} from '@css/contracts/src/data/index.ts';
import type {Step} from '@css/control/registry';
import type {Rec, SourceModule} from '../src/context.ts';
import {
  admittedLicences,
  catalogueRights,
  loadLicences,
} from '../src/common/licences.ts';
import type {OpError} from '../src/errors.ts';
import {MODULES} from '../src/modules.ts';
import {
  ADMISSION,
  LICENCES,
  firstInput,
  instance,
  FIXTURE_MODULES,
} from './harness.ts';

const code = (expected: string) => (e: OpError) => e.code === expected;
const tahot = FIXTURE_MODULES.get('tahot')!;
/** A module variant for tests: another edition, a division or an approved version. */
const variant = (
  id: string,
  change: Partial<SourceModule['source']>,
): [string, SourceModule] => [
  id,
  {source: {...tahot.source, id, ...change}, adapter: tahot.adapter},
];
const withModules = (...extra: [string, SourceModule][]) =>
  new Map([...FIXTURE_MODULES, ...extra]);
const steps = async (
  t: ReturnType<typeof instance>,
  id: string,
  ...ops: [string, object?][]
) => {
  for (const [op, args] of ops) await t.step(op as never, id, args as never);
};

test('aids and relations are published to the entry and passage-reference indexes', async () => {
  const t = instance();
  for (const id of ['tbesh', 'tbesg'])
    await steps(
      t,
      id,
      ['register', {admission: ADMISSION}],
      ['acquire'],
      ['prepare'],
      ['check'],
      ['index'],
    );
  const entries = t.saids.db
    .prepare(LOOKUPS.L5)
    .all('["tbesh"]', '["strong:H0430"]', 0) as unknown[];
  assert.equal(
    entries.length,
    1,
    'eStrong H0430 leads to its dStrong articles',
  );
  await t.step('register', 'openbible-xrefs', {admission: ADMISSION});
  await t.step('acquire', 'openbible-xrefs');
  await t.step('scheme', undefined, {
    scheme: 'eng-openbible',
    name: 'OpenBible.info English numbering',
    basis: 'OpenBible labels against NRSVA',
    tok: 'none',
    set: [
      {n: '2Cor.13.12', r: '2Cor.13.12', by: 'CSS-AI'},
      {n: '2Cor.13.13', r: '2Cor.13.12', by: 'CSS-AI'},
      {n: '2Cor.13.14', r: '2Cor.13.13', by: 'CSS-AI'},
    ],
  });
  await steps(t, 'openbible-xrefs', ['prepare'], ['check'], ['index']);
  const [first] = [...t.evidence.objects]
    .filter(([key]) => key.startsWith('rel/openbible-xrefs/Gen'))
    .map(([, bytes]) => readRecords(bytes).map(({record}) => record));
  assert.deepEqual(
    first.map(({id, votes}) => [id, votes]),
    [
      ['Gen.1.1~Prov.3.19', undefined],
      ['Gen.1.1~Jer.10.12', undefined],
      ['Gen.1.1~2Pet.3.5', undefined],
    ],
    'in Bible order, without votes and without the pairs with zero or fewer',
  );
  const both = (ch: string) =>
    (t.saids.db.prepare(LOOKUPS.L6).all('["openbible-xrefs"]', ch) as unknown[])
      .length;
  assert.ok(
    both('John.1') && both('John.10'),
    'a relation is found from both ends',
  );
  assert.ok(both('2Cor.13'), 'English 2 Cor 13:14 resolves through the map');
  assert.deepEqual(t.manifest('openbible-xrefs')!.schemes, ['eng-openbible']);
});

test('register refuses another edition; a new edition carries active corrections and their labels', async () => {
  const t = instance(
    withModules(
      variant('tahot-b', {
        identity: {...tahot.source.identity, edition: 'later edition'},
        cite: {c: 'B', by: {}},
      }),
    ),
  );
  await steps(
    t,
    'tahot',
    ['register', {admission: ADMISSION}],
    ['acquire', firstInput('tahot')],
  );
  await t.step('scheme', undefined, {
    scheme: 'heb-mt',
    name: 'h',
    basis: 'b',
    tok: 'step-heb',
    from: 'tahot',
  });
  await t.step('prepare', 'tahot');
  const word = (
    JSON.parse(
      new TextDecoder()
        .decode(t.evidence.objects.get('text/tahot/Gen.1.ndjson')!)
        .split('\n')[0],
    ) as {w: {t: string}[]}
  ).w[0].t;
  await t.step('record', 'tahot', {
    file: 'corrections',
    lines: [{at: 'Gen.1.1.0', field: 't', reads: word, note: 'n', by: 'STEP'}],
  });
  const changed = withModules(
    variant('tahot', {identity: {...tahot.source.identity, edition: 'other'}}),
  );
  await assert.rejects(
    instanceWith(t, changed).step('register', 'tahot', {}),
    code('input'),
  );
  // A replacement whose licence reference does not resolve fails before writing anything.
  const unresolved = withModules(
    variant('tahot-c', {
      identity: {...tahot.source.identity, edition: 'c'},
      licences: [{record: 'missing'}],
    }),
  );
  await assert.rejects(
    instanceWith(t, unresolved).step('register', 'tahot-c', {
      admission: ADMISSION,
      replaces: 'tahot',
    }),
    code('input'),
  );
  assert.ok(
    ![...t.maintenance.objects.keys()].some(key => key.includes('/tahot-c/')),
  );
  await t.step('register', 'tahot-b', {
    admission: ADMISSION,
    replaces: 'tahot',
  });
  const carried = new TextDecoder().decode(
    t.maintenance.objects.get(
      'backup/sources/tahot-b/records/corrections.ndjson',
    )!,
  );
  assert.match(carried, /"evidence":"tahot\/c-/);
  assert.equal(
    (t.manifest('tahot-b')!.cite as {by: Record<string, string>}).by.STEP,
    tahot.source.cite.by!.STEP,
  );
  // Replay of the completed step writes nothing; a correction that does not apply stops prepare.
  await t.step('register', 'tahot-b', {
    admission: ADMISSION,
    replaces: 'tahot',
  });
  assert.equal(t.ctx.counters.objects.put, 0);
});

test('rights: the manifest keeps the admitted references; index resolves them into the catalogue', async () => {
  const t = instance();
  await steps(
    t,
    'tbesh',
    ['register', {admission: ADMISSION}],
    ['acquire'],
    ['prepare'],
    ['check'],
    ['index'],
  );
  const admitted = t.manifest('tbesh')!.rights as {
    licences: {terms: string}[];
  };
  assert.deepEqual(admitted, {
    licences: [
      {
        record: 'stepbible',
        input: 'tbesh',
        revision: 'test-a',
        terms: admitted.licences[0].terms,
      },
      {
        record: 'stepbible-tbesh-online-bible',
        input: 'tbesh',
        excluded: 'the Meaning column (abridged BDB by Online Bible)',
        revision: 'test-b',
        terms: admitted.licences[1].terms,
      },
    ],
    notices: MODULES.get('tbesh')!.source.notices,
    admission: ADMISSION,
  });
  const catalogue = () =>
    JSON.parse(
      String(
        t.saids.db
          .prepare("SELECT rights FROM source WHERE id = 'tbesh'")
          .get()!.rights,
      ),
    ) as Rec;
  assert.deepEqual(catalogue(), {
    license: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'Test attribution A',
    notices: [
      'Test request A',
      ...MODULES.get('tbesh')!.source.notices,
      'Not included: the Meaning column (abridged BDB by Online Bible) (Test provider B: Separate permission required).',
    ],
  });
  // A corrected attribution reaches the catalogue on the next index, without admission.
  const records = (change: Rec) =>
    new Map([
      ...LICENCES,
      [
        'stepbible',
        {
          ...LICENCES.get('stepbible')!,
          scopes: [
            {...LICENCES.get('stepbible')!.scopes[0], ...change},
            LICENCES.get('stepbible')!.scopes[1],
          ],
        },
      ],
    ]);
  t.ctx.licences = records({attribution: 'Corrected attribution A'});
  assert.deepEqual(await t.step('index', 'tbesh'), {skipped: true});
  assert.equal(catalogue().attribution, 'Corrected attribution A');
  assert.deepEqual(t.manifest('tbesh')!.rights, admitted);
  // Changed conditions stop indexing and registering until a new admission is recorded.
  t.ctx.licences = records({conditions: ['A new condition']});
  await assert.rejects(t.step('index', 'tbesh'), code('rights'));
  await assert.rejects(t.step('register', 'tbesh'), code('rights'));
  await t.step('register', 'tbesh', {admission: `${ADMISSION}c`});
  await t.step('index', 'tbesh');
  t.ctx.licences = LICENCES;
});

test('a changed evidence scope withdraws the source until it is prepared and checked again', async () => {
  const t = instance();
  const pipeline = [
    ['register', {admission: ADMISSION}],
    ['acquire'],
    ['prepare'],
    ['check'],
    ['index'],
  ] as [string, object?][];
  await steps(t, 'tbesh', ...pipeline);
  // Changed terms with a new admission keep the accepted evidence and the catalogue row.
  t.ctx.licences = new Map([
    ...LICENCES,
    [
      'stepbible-tbesh-online-bible',
      {
        ...LICENCES.get('stepbible-tbesh-online-bible')!,
        scopes: [
          {
            ...LICENCES.get('stepbible-tbesh-online-bible')!.scopes[0],
            conditions: ['Permission granted'],
          },
        ],
      },
    ],
  ]);
  await t.step('register', 'tbesh', {admission: `${ADMISSION}b`});
  assert.ok(t.present('tbesh', t.saids.db));
  assert.equal((t.manifest('tbesh')!.acceptance as Rec).result, 'passed');
  // Dropping the exclusion changes what the evidence may contain: withdrawn, acceptance cleared.
  const tbesh = MODULES.get('tbesh')!;
  const wider = withModules([
    'tbesh',
    {
      source: {...tbesh.source, licences: [tbesh.source.licences[0]]},
      adapter: tbesh.adapter,
    },
  ]);
  const run = instanceWith(t, wider);
  await run.step('register', 'tbesh', {admission: `${ADMISSION}c`});
  assert.equal(t.present('tbesh', t.saids.db), false);
  assert.equal(t.manifest('tbesh')!.acceptance, null);
  await assert.rejects(run.step('index', 'tbesh', {}), code('check'));
  for (const op of ['prepare', 'check', 'index'])
    await run.step(op as Step['op'], 'tbesh', {});
  assert.ok(t.present('tbesh', t.saids.db));
});

test('register: another scope needs a new admission; references must name one recorded scope', async () => {
  const t = instance();
  await t.step('register', 'tbesh', {admission: ADMISSION});
  // Another scope is another licence basis: refused without a new admission, recorded with one.
  const tbesh = MODULES.get('tbesh')!;
  const other = withModules([
    'tbesh',
    {
      source: {
        ...tbesh.source,
        licences: [{record: 'stepbible', input: 'other-a'}],
      },
      adapter: tbesh.adapter,
    },
  ]);
  await assert.rejects(
    instanceWith(t, other).step('register', 'tbesh', {}),
    code('rights'),
  );
  await instanceWith(t, other).step('register', 'tbesh', {
    admission: `${ADMISSION}b`,
  });
  assert.equal(
    (t.manifest('tbesh')!.rights as {licences: Rec[]}).licences[0].revision,
    'test-a2',
  );
  // A reference that names no single recorded scope fails before any write.
  for (const licences of [
    [{record: 'missing'}],
    [{record: 'stepbible'}],
    [{record: 'stepbible', input: 'tbesh', excluded: 'all'}],
  ]) {
    const bad = withModules([
      'bad',
      {source: {...tbesh.source, id: 'bad', licences}, adapter: tbesh.adapter},
    ]);
    await assert.rejects(
      instanceWith(t, bad).step('register', 'bad', {admission: ADMISSION}),
      code('input'),
    );
  }
  assert.equal(t.manifest('bad'), null);
  assert.equal(loadLicences(new URL('missing/', import.meta.url)).size, 0);
});

test('every pilot module resolves against the provider catalogue of collection/licences', () => {
  const records = loadLicences(
    new URL('../../collection/licences/', import.meta.url),
  );
  for (const {source} of MODULES.values()) {
    const licences = admittedLicences(source, records);
    const rights = catalogueRights(
      source.id,
      {licences, notices: source.notices},
      records,
    );
    assert.ok(rights.license && rights.attribution, source.id);
    // A specific owner authorization is not a public licence URL.
    if (source.id === 'character-study') assert.equal(rights.url, '');
    else assert.ok(rights.url, source.id);
    assert.equal(
      rights.notices.filter(n => n.startsWith('Not included:')).length,
      source.licences.filter(ref => ref.excluded).length,
    );
  }
  // The text modules must explicitly declare every acquired STEP input.
  for (const id of ['tahot', 'tagnt']) {
    const {source} = MODULES.get(id)!;
    const admitted = admittedLicences(source, records);
    assert.deepEqual(
      admitted.map(ref => ref.input),
      source.inputs.map(input => input.name.replace(/\.txt$/, '')),
    );
    assert.ok(
      admitted.every(ref => ref.record === 'stepbible' && !ref.excluded),
    );
    assert.ok(
      admitted.every(ref =>
        source.inputs.some(
          input =>
            input.name === ref.input + '.txt' &&
            input.url?.includes(ref.revision),
        ),
      ),
    );
  }
  // A rolling dataset is credited without the date of the snapshot its licence was verified on.
  const openbible = MODULES.get('openbible-xrefs')!.source;
  assert.equal(
    catalogueRights(
      openbible.id,
      {
        licences: admittedLicences(openbible, records),
        notices: openbible.notices,
      },
      records,
    ).attribution,
    'OpenBible.info, Bible Cross References, https://www.openbible.info/labs/cross-references/',
  );
});

/** The same stores under other modules. */
function instanceWith(
  t: ReturnType<typeof instance>,
  modules: ReturnType<typeof withModules>,
) {
  return {
    step: (op: Step['op'], id: string, args: Rec) => {
      const saved = t.ctx.modules;
      t.ctx.modules = modules;
      return t.step(op, id, args).finally(() => (t.ctx.modules = saved));
    },
  };
}

test('an approved version is acquired and prepared only as exactly its pinned files', async () => {
  // An approved version of two declared inputs, both served with the fixture bytes.
  const declared = tahot.source.inputs.slice(0, 2);
  const approved = variant('approved', {
    approved_version: true,
    inputs: declared,
  });
  const t = instance(withModules(approved));
  const url = declared[0].url!;
  t.web.routes.set(declared[1].url!, t.web.routes.get(url)!);
  await t.step('register', 'approved', {
    admission: ADMISSION,
    version: '1',
    pins: declared.map(i => ({name: i.name, sha256: '0'.repeat(64)})),
  });
  await assert.rejects(t.step('acquire', 'approved'), code('upstream'));
  assert.equal(t.maintenance.objects.size, 1, 'only the manifest');
  // With the pinned bytes, acquisition succeeds; a check before prepare fails on the approved version.
  const bytes = new Uint8Array(await t.web.routes.get(url)!().arrayBuffer());
  const {createHash} = await import('node:crypto');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await t.step('register', 'approved', {
    admission: ADMISSION,
    version: '2',
    pins: declared.map(i => ({name: i.name, sha256})),
  });
  // Only exactly the approved files are acquired: an omitted pin, another name or a repeat fails first.
  const file = (name: string) => ({name, url});
  for (const files of [
    [file(declared[0].name)],
    [file(declared[0].name), file('other.txt')],
    [file(declared[0].name), file(declared[0].name)],
  ])
    await assert.rejects(t.step('acquire', 'approved', {files}), code('input'));
  assert.equal(t.web.requested.length, 1, 'nothing fetched for those');
  await t.step('acquire', 'approved');
  await assert.rejects(t.step('check', 'approved'), code('input'));
  // Stored inputs that are not the approved set are not prepared.
  const manifestKey = 'backup/sources/approved/manifest.json';
  const stored = t.manifest('approved')!;
  t.maintenance.objects.set(
    manifestKey,
    new TextEncoder().encode(
      JSON.stringify({
        ...stored,
        inputs: (stored.inputs as Rec[]).slice(0, 1),
      }),
    ),
  );
  await assert.rejects(t.step('prepare', 'approved'), code('input'));
});

test('acquisition: origins, redirects and reuse of committed inputs', async () => {
  const t = instance();
  const url = tahot.source.inputs[0].url!;
  await t.step('register', 'tahot', {admission: ADMISSION});
  // A second input that fails leaves nothing written.
  await assert.rejects(t.step('acquire', 'tahot'), code('upstream'));
  assert.deepEqual(t.manifest('tahot')!.inputs, []);
  // Redirects: relative locations resolve against the response; other origins fail before the body.
  t.web.routes.set(
    'https://raw.githubusercontent.com/moved',
    () => new Response(null, {status: 302, headers: {location: '/elsewhere'}}),
  );
  t.web.routes.set(
    'https://raw.githubusercontent.com/elsewhere',
    () =>
      new Response(null, {
        status: 302,
        headers: {location: 'https://evil.example/x'},
      }),
  );
  await assert.rejects(
    t.step('acquire', 'tahot', {
      files: [{name: 'x.txt', url: 'https://raw.githubusercontent.com/moved'}],
    }),
    (e: OpError) => /evil.example is not an admitted/.test(e.message),
  );
  assert.ok(!t.web.requested.includes('https://evil.example/x'));
  await t.step('acquire', 'tahot', firstInput('tahot'));
  const requests = t.web.requested.filter(u => u === url).length;
  await t.step('acquire', 'tahot', firstInput('tahot'));
  assert.equal(
    t.web.requested.filter(u => u === url).length,
    requests,
    'a committed input is reused',
  );
  const key = (t.manifest('tahot')!.inputs as {key: string}[])[0].key;
  t.maintenance.objects.set(key, new Uint8Array([1]));
  await assert.rejects(
    t.step('acquire', 'tahot', firstInput('tahot')),
    code('upstream'),
  );
});

test('valuable sources keep their accepted copy; restore and a forced check bring it back', async () => {
  const t = instance();
  await steps(
    t,
    'tbesh',
    ['register', {admission: ADMISSION}],
    ['acquire'],
    ['prepare'],
    ['check'],
  );
  await t.step('register', 'tbesh', {valuable: true, reason: 'test'});
  const m = t.manifest('tbesh')!;
  assert.match(
    String((m.inputs as {key: string}[])[0].key),
    /^backup\/sources\/tbesh\/inputs\//,
  );
  assert.match(
    String((m.accepted as {prepared: string}).prepared),
    /^[0-9a-f]{64}$/,
  );
  assert.equal(
    [...t.maintenance.objects.keys()].filter(k => k.startsWith('work/')).length,
    0,
  );
  // Simulate a restore instance: evidence lost and acceptance not trusted.
  for (const key of [...t.evidence.objects.keys()])
    t.evidence.objects.delete(key);
  await t.step('restore', 'tbesh');
  assert.equal(t.manifest('tbesh')!.acceptance, null);
  await steps(t, 'tbesh', ['check', {force: true}], ['index']);
  assert.ok(t.present('tbesh', t.saids.db));
  // A prepare of a valuable source never writes prepared/.
  const prepared = [...t.maintenance.objects.keys()].filter(k =>
    k.includes('/prepared/'),
  ).length;
  await t.step('record', 'tbesh', {
    file: 'enrichments',
    lines: [{at: 'strong:H0001G', e: {k: 1}, by: 'CSS-AI'}],
  });
  await t.step('prepare', 'tbesh');
  assert.equal(
    [...t.maintenance.objects.keys()].filter(k => k.includes('/prepared/'))
      .length,
    prepared,
  );
  // Demotion and promotion of a source whose accepted evidence was replaced.
  await t.step('register', 'tbesh', {valuable: false, reason: 'test'});
  await assert.rejects(
    t.step('register', 'tbesh', {valuable: true, reason: 'again'}),
    code('input'),
  );
});

test('supersede, removal, cleanup and purge', async () => {
  const t = instance();
  await steps(
    t,
    'tbesg',
    ['register', {admission: ADMISSION}],
    ['acquire'],
    ['prepare'],
  );
  const id = 'strong:G0746G';
  await t.step('record', 'tbesg', {
    file: 'corrections',
    lines: [
      {at: id, field: 'gloss', reads: 'beginning', note: 'n', by: 'CSS-AI'},
    ],
  });
  const c = String(
    JSON.parse(
      new TextDecoder().decode(
        t.maintenance.objects.get(
          'backup/sources/tbesg/records/corrections.ndjson',
        )!,
      ),
    ).id,
  );
  const decision = 'https://example.org/decisions/2';
  await t.step('supersede', 'tbesg', {correction: c, by: null, decision});
  await t.step('supersede', 'tbesg', {correction: c, by: null, decision});
  assert.equal((t.manifest('tbesg')!.superseded as unknown[]).length, 1);
  await steps(t, 'tbesg', ['prepare'], ['check'], ['index']);
  await t.step('remove', 'tbesg', {decision});
  await t.step('remove', 'tbesg', {decision});
  assert.equal(t.present('tbesg', t.saids.db), false);
  assert.equal(
    t.saids.db.prepare('SELECT count(*) AS n FROM entry').get()!.n,
    0,
  );
  await assert.rejects(t.step('prepare', 'tbesg'), code('rights'));
  await t.step('cleanup', 'tbesg', {purge: true, decision});
  const m = t.manifest('tbesg')!;
  assert.deepEqual(
    [m.inputs, m.basis, (m.removed as {purged?: object}).purged !== undefined],
    [[], [], true],
  );
  assert.deepEqual([...t.evidence.objects.keys()], []);
  assert.deepEqual(
    [...t.maintenance.objects.keys()],
    ['backup/sources/tbesg/manifest.json'],
  );
});

test('a division change of blocks withdraws its texts until their index steps run', async () => {
  const t = instance(withModules(variant('tahot', {division: 'heb-mt-1'})));
  const unit = (to: string) => ({
    u: 'heb-mt-1:Gen.1.1',
    name: 'Opening',
    r: [['Gen.1.1', to]],
    by: 'CSS-AI',
  });
  await steps(
    t,
    'tahot',
    ['register', {admission: ADMISSION}],
    ['acquire', firstInput('tahot')],
  );
  await t.step('scheme', undefined, {
    scheme: 'heb-mt',
    name: 'h',
    basis: 'b',
    tok: 'step-heb',
    from: 'tahot',
  });
  await t.step('division', undefined, {
    division: 'heb-mt-1',
    units: [unit('Gen.2.3')],
    scheme: 'heb-mt',
    basis: 'b',
    books: ['Gen'],
  });
  await steps(t, 'tahot', ['prepare'], ['check'], ['index']);
  assert.ok(t.present('tahot'));
  assert.deepEqual(
    await t.step('division', undefined, {
      division: 'heb-mt-1',
      units: [unit('Gen.1.5')],
      scheme: 'heb-mt',
      basis: 'b',
      books: ['Gen'],
    }),
    {affected: ['tahot']},
  );
  assert.equal(t.present('tahot'), false);
  await t.step('index', 'tahot');
  assert.ok(t.present('tahot'));
});

test('register connects an accepted text to its recorded division without changing evidence', async () => {
  const modules = new Map(FIXTURE_MODULES);
  const t = instance(modules);
  for (const [id, scheme, book, end] of [
    ['tahot', 'heb-mt', 'Gen', 'Gen.2.3'],
    ['tagnt', 'grk-na', 'John', 'John.1.18'],
  ] as const) {
    const source = MODULES.get(id)!;
    const division = `${scheme}-1`;
    assert.equal(source.source.division, division);
    await steps(
      t,
      id,
      ['register', {admission: ADMISSION}],
      ['acquire', firstInput(id)],
    );
    await t.step('scheme', undefined, {
      scheme,
      name: scheme,
      basis: 'Fixture',
      tok: source.source.tok,
      from: id,
    });
    await steps(t, id, ['prepare'], ['check'], ['index']);
    const before = t.manifest(id)!;
    const evidence = new Map(
      [...t.evidence.objects].filter(([key]) => key.startsWith(`text/${id}/`)),
    );
    const verse = `${book}.1.1`;
    const unit = `${division}:${verse}`;
    await t.step('division', undefined, {
      division,
      scheme,
      basis: 'Fixture',
      books: [book],
      units: [
        {
          u: unit,
          name: 'Opening',
          r: [[verse, end]],
          sub: [{name: 'Beginning', r: [[verse, verse]], by: 'CSS-AI'}],
          by: 'CSS-AI',
        },
      ],
    });
    assert.ok(t.present(id));
    modules.set(id, source);
    await t.step('register', id);
    assert.equal(t.present(id), false);
    assert.deepEqual(t.manifest(id)!.acceptance, before.acceptance);
    await t.step('index', id);
    assert.ok(t.present(id));
    const row = t.text.db
      .prepare(LOOKUPS.L2)
      .get(JSON.stringify([id]), JSON.stringify([`${book}.1`]));
    assert.ok(String(row!.v).includes(unit));
    assert.equal(
      t.text.db.prepare('SELECT division FROM source WHERE id = ?').get(id)!
        .division,
      division,
    );
    assert.deepEqual(t.manifest(id)!.accepted, before.accepted);
    for (const [key, bytes] of evidence)
      assert.equal(t.evidence.objects.get(key), bytes);
  }
});
