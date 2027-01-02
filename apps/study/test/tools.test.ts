/** The evidence tools on the connected collection: resolution, context, keys, entries, links, occurrences, sources. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collection} from './harness.ts';
import {shortView} from '../src/ops/passage.ts';
import type {Json} from './harness.ts';

const c = await collection();
const ok = async (name: Parameters<typeof c.call>[0], args: object) => {
  const {body, error} = await c.call(name, args);
  assert.ok(!error, JSON.stringify(body));
  return body;
};
const texts = (body: Json, ref: string) =>
  body.passages.find((p: Json) => p.ref === ref)?.texts ?? [];

test('reader and native references resolve through the passage index and the scheme map', async () => {
  const body = await ok('passage', {
    refs: [
      'Gen.31.55',
      'Mark.12.15',
      'heb-mt:Gen.32.1',
      'heb-mt:Gen.32',
      'Gen.1.40',
      'Exod.1.1',
      'heb-mt:Gen.31.55',
    ],
    context: 'none',
  });
  // Reader Gen 31:55 is Hebrew Gen 32:1 (an `r` row); the native reference reads the `n` row.
  assert.deepEqual(texts(body, 'Gen.31.55')[0].req, [
    ['Gen.32.1', [['Gen.31.55']], 'heb-mt-1:Gen.31.43'],
  ]);
  assert.deepEqual(texts(body, 'heb-mt:Gen.32.1')[0].req, [
    ['Gen.32.1', [['Gen.31.55']], 'heb-mt-1:Gen.31.43'],
  ]);
  // NA Mark 12:14 ends inside NRSV 12:15: its word range, then the whole native 12:15, records in native order.
  const mark = texts(body, 'Mark.12.15')[0];
  assert.deepEqual(mark.req, [
    ['Mark.12.14', [['Mark.12.15', 7, 11]], null],
    ['Mark.12.15', [['Mark.12.15']], null],
  ]);
  assert.deepEqual(
    mark.records.map((r: Json) => r.r),
    ['Mark.12.14', 'Mark.12.15'],
  );
  // A native chapter lists the native verses no source holds as gaps.
  assert.deepEqual(texts(body, 'heb-mt:Gen.32')[0].gaps, [
    ['Gen.32.3', 'Gen.32.32'],
  ]);
  const native = body.passages.find((p: Json) => p.ref === 'heb-mt:Gen.31.55');
  assert.deepEqual(
    native.unmapped,
    ['Gen.31.55'],
    'a label the map does not know is not read through it',
  );
  assert.deepEqual(body.missing, [
    ['Gen.1.40', 'not_reader'],
    ['Exod.1.1', 'none'],
    ['heb-mt:Gen.31.55', 'none'],
  ]);
  // A reader chapter reports the verses the source lacks.
  const chapter = await ok('passage', {refs: ['Gen.31'], context: 'none'});
  assert.deepEqual(texts(chapter, 'Gen.31')[0].gaps, [
    ['Gen.31.1', 'Gen.31.54'],
  ]);
  for (const [refs, message] of [
    [['Gen.51.1'], /not an NRSVA chapter/],
    [['Foo.1.1'], /unknown book Foo; books are Gen Exod/],
    [['Gen.2.1-1.1'], /ends before it starts/],
    [['Gen.50.1-Exod.1.1'], /a reference is \[scheme:\]book/],
    [['Gen.1.1-30.1'], /at most 12 chapters/],
  ] as const) {
    const {body: failed, error} = await c.call('passage', {refs});
    assert.ok(error);
    assert.equal(failed.error.code, 'invalid_input');
    assert.match(failed.error.message, message);
  }
});

/** What a verse record short of `full` must hold of each stored word. */
function reducedWord(stored: Json, text: boolean): Json {
  const word = {...stored};
  delete word.ss;
  delete word.root;
  if (typeof word.ref === 'string' && word.ref.includes('#')) {
    const verse = word.ref.split('#')[0];
    if (/[([{]/.test(verse)) word.ref = verse;
    else delete word.ref;
  }
  if (/^#\d+$/.test(word.conj ?? '')) delete word.conj;
  if (!text) return word;
  for (const name of 'lem l m g a tr tags alt conj'.split(' '))
    delete word[name];
  if (word.v)
    word.v = word.v.map((v: Json) => {
      const reading = {...v};
      delete reading.lem;
      delete reading.l;
      delete reading.m;
      return reading;
    });
  return word;
}

const UNSAID = /^(strong|morph-heb|morph-grk):/;

/** A delivered word with its fields by name, identifiers without unsaid scheme. */
function named(word: Json): Json {
  if (typeof word === 'string') return {t: word};
  if (!Array.isArray(word)) return word;
  const others = typeof word.at(-1) === 'object' ? word.at(-1) : {};
  const [t, lem, l, m, tr] = word.filter(value => typeof value === 'string');
  return {
    t,
    lem,
    l: l ? l.split(' ') : [],
    m,
    ...(tr !== undefined && {tr}),
    ...others,
  };
}

/** The fields a row must hold, of a word it has lost only repeating `tags` from. */
function rowed(word: Json, delivered: Json): Json {
  if (!Array.isArray(delivered)) return word;
  const kept = {...word};
  if (named(delivered).tags === undefined && kept.tags !== undefined) {
    for (const [, form, sense] of kept.tags.matchAll(
      /\{[^=]*=([^=]*)=(.*?)\}/g,
    ))
      assert.deepEqual([form, sense], [kept.lem, ''], 'tags add nothing');
    delete kept.tags;
  }
  kept.l = kept.l.map((id: string) => id.replace(UNSAID, ''));
  kept.m = kept.m.replace(UNSAID, '');
  return kept;
}

test('short of full, a verse loses only the listed word fields', async () => {
  const refs = [
    'Gen.1.1',
    'Gen.31.55',
    'John.1.1',
    'John.7.53',
    'Mark.12.14-15',
  ];
  const verses = (body: Json) =>
    body.passages.flatMap((p: Json) =>
      p.texts.flatMap((x: Json) =>
        x.records.map((r: Json) => [`${p.ref}|${x.src}`, x, r]),
      ),
    );
  const full = await c.follow('passage', {refs, detail: 'full'});
  const stored = new Map(
    full
      .flatMap(verses)
      .filter(([, , r]: Json) => r.w)
      .map(([at, , r]: Json) => [`${at}|${r.r}`, r]),
  );
  const seen = new Set<string>();
  for (const detail of ['standard', 'text']) {
    for (const body of await c.follow('passage', {refs, detail}))
      for (const [at, source, record] of verses(body)) {
        if (!record.w) continue;
        const was: Json = stored.get(`${at}|${record.r}`);
        const asked = source.req?.some((q: Json) => q[0] === record.r);
        const text = detail === 'text' || !asked;
        const {w, usual, ...others} = record;
        const {w: words, ...rest} = was;
        assert.deepEqual(others, rest, `${at} ${record.r}`);
        assert.deepEqual(
          w.map((word: Json) => ({
            ...usual,
            ...named(word),
          })),
          words.map((word: Json, i: number) =>
            rowed(reducedWord(word, text), w[i]),
          ),
          `${at} ${record.r} ${detail}`,
        );
        for (const word of words)
          for (const name of ['mv', 'sv', 'ed', 'rc', 'v', 'e'])
            if (word[name] !== undefined) seen.add(name);
        if (usual?.ref) seen.add('numbering');
        if (words.some((x: Json) => /[»«]/.test(x.conj ?? '')))
          seen.add('link');
      }
  }
  // The fixtures hold the cases the rule could lose.
  for (const name of ['numbering', 'link', 'mv', 'ed'])
    assert.ok(seen.has(name), `no ${name} in the fixtures: ${[...seen]}`);
});

test('variants, reconstructions, enrichments and verse fields pass the reduced views', () => {
  const variant = {w: ['B'], t: 'β', lem: 'β', l: ['strong:G2'], m: 'x', n: []};
  const record = {
    r: 'John.1.1',
    w: [
      {t: 'α', w: ['A'], lem: 'α', v: [variant]},
      {t: 'γ', w: ['A'], rc: 1, e: [{by: 'x'}]},
      {t: 'δ', w: ['A']},
    ],
    sup: 1,
    n: [{t: 'src', b: 'note'}],
  };
  assert.deepEqual(JSON.parse(shortView(structuredClone(record), true)), {
    r: 'John.1.1',
    usual: {w: ['A']},
    w: [
      {t: 'α', v: [{w: ['B'], t: 'β', n: []}]},
      {t: 'γ', rc: 1, e: [{by: 'x'}]},
      'δ',
    ],
    sup: 1,
    n: [{t: 'src', b: 'note'}],
  });
  // A word without a shared field keeps the others from having it stated once.
  const bare = {r: 'John.1.1', w: [{t: 'α', w: ['A']}, {t: 'β'}]};
  assert.deepEqual(JSON.parse(shortView(structuredClone(bare), true)), {
    r: 'John.1.1',
    w: [{t: 'α', w: ['A']}, 'β'],
  });
});

test('an analysed word is a row that keeps every field but repeating tags', () => {
  const rows = (w: Json[]) =>
    JSON.parse(shortView({r: 'Gen.1.1', w: structuredClone(w)}, false)).w;
  const word = {
    t: 'בְּ/רֵאשִׁית',
    lem: 'רֵאשִׁית',
    l: ['strong:H9003', 'strong:H7225G'],
    m: 'morph-heb:HR/Ncfsa',
    tr: 'be./re.Shit',
    tags: 'H9003=ב=/{H7225G=רֵאשִׁית=}',
  };
  const start = [word.t, word.lem, 'H9003 H7225G', 'HR/Ncfsa', 'be./re.Shit'];
  assert.deepEqual(rows([word]), [start]);
  // A sense, another lemma or a form this rule does not know stays.
  for (const tags of ['{H7225G=רֵאשִׁית=first}', '{H7225G=ראש=}', 'unknown'])
    assert.deepEqual(rows([{...word, tags}]), [[...start, {tags}]]);
  const {tr, ...bare} = word;
  assert.deepEqual(rows([{...bare, v: [{t: 'x', l: ['strong:H1']}]}]), [
    [...start.slice(0, 4), {v: [{t: 'x', l: ['strong:H1']}]}],
  ]);
  // Another scheme is said, and a word without complete analysis names its fields.
  assert.equal(rows([{...word, l: ['note:n1']}])[0][2], 'note:n1');
  assert.deepEqual(rows([{t: 'x', lem: 'x', tr}]), [{t: 'x', lem: 'x', tr}]);
});

test('verses without their context come with the outline of their units', async () => {
  const refs = ['Gen.1.1', 'Gen.31.55', 'Mark.12.15'];
  const body = await ok('passage', {refs, context: 'none'});
  assert.deepEqual(body.units, {
    'heb-mt-1:Gen.1.1': {
      name: 'Creation',
      r: [['Gen.1.1', 'Gen.2.3']],
      links: [{name: 'Cain and Abel', refs: [['Gen.4.1', 'Gen.4.16']]}],
    },
    'heb-mt-1:Gen.31.43': {
      name: 'Covenant at Mizpah',
      r: [['Gen.31.43', 'Gen.32.3']],
    },
  });
  assert.deepEqual(
    texts(body, 'Gen.31.55')[0].records.map((r: Json) => r.r),
    ['Gen.32.1'],
    'the context verse stays out',
  );
});

test('context blocks carry their units; the text view keeps wording, witnesses and notes', async () => {
  const body = await ok('passage', {refs: ['Gen.1.1', 'Gen.31.55']});
  const unit = body.units['heb-mt-1:Gen.1.1'];
  assert.deepEqual(unit.sub, [
    {name: 'The first day', r: [['Gen.1.1', 'Gen.1.5']], by: 'CSS-AI'},
  ]);
  assert.deepEqual(
    unit.links[0].refs,
    [['Gen.4.1', 'Gen.4.16']],
    'a link leads by reader references',
  );
  assert.ok(body.units['heb-mt-1:Gen.31.43'], 'a block spanning chapters');
  const block = texts(body, 'Gen.31.55')[0].records;
  assert.deepEqual(
    block.map((r: Json) => r.r),
    ['Gen.32.1', 'Gen.32.2'],
    'the block gives the context verse',
  );
  assert.equal(body.view, 'context');
  assert.ok(
    named(block[0].w[0]).lem && !named(block[1].w[0]).lem,
    'requested verse analysed, context verse in text view',
  );
  const all = await ok('passage', {refs: ['John.7.53'], detail: 'text'});
  const full = await ok('passage', {refs: ['John.7.53'], detail: 'full'});
  const standard = await ok('passage', {refs: ['John.7.53']});
  assert.equal(all.view, 'all');
  const first = (body: Json) =>
    texts(body, 'John.7.53')[0].records.find((r: Json) => r.r === 'John.7.53');
  const [plain, asked, stored] = [first(all), first(standard), first(full)];
  assert.ok(!stored.usual, 'full gives the record as stored');
  // Short of full, the usual witnesses and type are stated once; a word that
  // differs keeps its own, and every word keeps its position.
  for (const view of [plain, asked]) {
    assert.ok(view.usual.w.length);
    assert.equal(view.w.length, stored.w.length);
    for (const [i, delivered] of view.w.entries()) {
      const word = named(delivered);
      const source = stored.w[i];
      assert.equal(word.t, source.t);
      assert.deepEqual(word.w ?? view.usual.w, source.w);
      assert.deepEqual(word.type ?? view.usual.type, source.type);
      for (const name of ['ss', 'root']) assert.ok(!(name in word));
    }
  }
  assert.ok(
    asked.w.every((w: Json, i: number) => named(w).lem === stored.w[i].lem),
  );
  assert.ok(
    plain.w.every((w: Json) => !('lem' in named(w))),
    'the text view omits the word analysis',
  );
});

test('keys come from the requested words only and each batch is one valid entries call', async () => {
  const body = await ok('passage', {
    refs: ['Mark.12.15'],
    keys: true,
    context: 'none',
  });
  const [batch] = texts(body, 'Mark.12.15')[0].keys;
  assert.ok(batch.includes('strong:G1325') && batch.includes('lemma:διδωμι'));
  assert.ok(
    !batch.includes('strong:G1321'),
    'words of Mark 12:14 before the NRSV verse are not keys',
  );
  const sources = Array.from(
    {length: 20},
    (_, i) => `s${String(i).padStart(2, '0')}`,
  );
  assert.ok(!(await c.call('entries', {keys: batch, sources})).error);
  const strong = await ok('passage', {
    refs: ['Mark.12.15'],
    keys: true,
    ns: ['strong'],
    context: 'none',
  });
  assert.ok(
    texts(strong, 'Mark.12.15')[0]
      .keys.flat()
      .every((k: string) => k.startsWith('strong:')),
  );
});

test('entries by identifier and lemma give an article once per window', async () => {
  const body = await ok('entries', {
    keys: ['strong:H0001', 'lemma:אָב', 'strong:G9999'],
    sources: ['tbesh', 'tbesg'],
  });
  assert.deepEqual(body.keys, ['strong:H0001', 'lemma:אב', 'strong:G9999']);
  const [byId, byLemma] = body.entries;
  assert.ok(!('c' in byId));
  assert.deepEqual(
    byId.a.map((a: Json) => a.id),
    ['strong:H0001G', 'strong:H0001H', 'strong:H0001I'],
  );
  assert.deepEqual(
    byLemma.a,
    ['strong:H0001G', 'strong:H0001H', 'strong:H0001I'],
    'repeats as ids',
  );
  assert.deepEqual(body.missing, [['strong:G9999', 'none']]);
  assert.deepEqual(body.none, ['tbesg']);
  assert.equal(body.src.tbesh.kind, 'aid');
  const {body: bad} = await c.call('entries', {keys: ['foo:1']});
  assert.equal(bad.error.code, 'invalid_input');
});

test('links find a relation from both ends, by native reference through the map, and by kind', async () => {
  const relation = 'John.1.1~John.10.30-John.10.33';
  for (const ref of ['John.1.1', 'John.10.31']) {
    const sources = ['openbible-xrefs'];
    const body = await ok('links', {ref, kinds: ['relation'], sources});
    assert.ok(
      body.links.some((l: Json) => l.rec.id === relation),
      ref,
    );
    assert.ok(body.links.every((l: Json) => l.src === 'openbible-xrefs'));
  }
  const native = await ok('links', {ref: 'eng-openbible:2Cor.13.14'});
  assert.deepEqual(
    native.links.map((l: Json) => [l.at, l.exact, l.rec.id]),
    [
      '2Cor.13.14~2Cor.8.9',
      'John.5.23~2Cor.13.14',
      'John.14.26~2Cor.13.14',
    ].map(id => [['2Cor.13.13', '2Cor.13.13'], true, id]),
  );
  const notes = await ok('links', {ref: 'Gen.1.1', kinds: ['support']});
  assert.ok(
    notes.links.length && notes.links.every((l: Json) => l.src === 'uw-tn'),
  );
  // Absence comes from the overlapping evidence: syn-rel indexes Gen.1.1 only, in the same chapter row.
  const absent = await ok('links', {ref: 'Gen.1.2', sources: ['syn-rel']});
  assert.deepEqual(
    [absent.links, absent.none, absent.missing],
    [[], ['syn-rel'], [['Gen.1.2', 'none']]],
  );
  const {body: wide} = await c.call('links', {ref: 'Gen.1.1-50.26'});
  assert.match(wide.error.message, /at most 12 chapters/);
  // A further page whose directory span [3, 5] overlaps verse 4 but whose entries do not.
  const gap = await ok('links', {ref: 'John.5.4', sources: ['syn-gap']});
  assert.deepEqual(
    [gap.links, gap.none, gap.missing],
    [[], ['syn-gap'], [['John.5.4', 'none']]],
  );
  const near = await ok('links', {ref: 'John.5.3', sources: ['syn-gap']});
  assert.deepEqual(
    [near.links.map((l: Json) => l.rec.id), near.none],
    [['gap:200'], undefined],
  );
});

test('links bounds a native reference without a map by what can be counted', async () => {
  const bare = await collection();
  bare.t.evidence.objects.delete('schemes/grk-na/Mark.ndjson');
  const message = async (ref: string) =>
    (await bare.call('links', {ref})).body.error?.message;
  assert.match(
    (await message('grk-na:Mark.1.1-12.1'))!,
    /no map, so the verses of a range across chapters cannot be bounded/,
  );
  assert.match((await message('grk-na:Mark.12.1-12.300'))!, /250 verses/);
  assert.equal(await message('grk-na:Mark.12'), undefined);
  assert.equal(await message('grk-na:Mark.12.1-12.40'), undefined);
});

test('a native range covers every chapter it names, and its verse bound counts the labels the lookup returns', async () => {
  const bare = await collection();
  bare.t.evidence.objects.delete('schemes/grk-na/Mark.ndjson');
  bare.t.evidence.objects.delete('schemes/grk-na/EsthGr.ndjson');
  // Without a map section the intervening chapter 12 is still read.
  const {body} = await bare.call('passage', {
    refs: ['grk-na:Mark.11.1-13.2'],
    context: 'none',
  });
  const [tagnt] = texts(body, 'grk-na:Mark.11.1-13.2');
  assert.ok(tagnt.req.some((r: Json) => r[0].startsWith('Mark.12.')));
  const refused = async (args: object, bounds = {}) =>
    (await bare.call('passage', args, bounds)).body.error.message;
  assert.match(
    await refused({refs: ['grk-na:EsthGr.A.1-C.1']}),
    /chapters between A and C are not known/,
  );
  const held = tagnt.req.filter((r: Json) => r[0].startsWith('Mark.12.'));
  assert.match(
    await refused({refs: ['grk-na:Mark.12']}, {MAX_VERSES: held.length - 1}),
    /at most 12 chapters and \d+ verses/,
  );
  // A later reference beyond the bound starts the next window instead.
  const {body: first} = await bare.call(
    'passage',
    {refs: ['John.1.1', 'grk-na:Mark.12'], context: 'none'},
    {MAX_VERSES: held.length},
  );
  assert.deepEqual(
    first.passages.map((p: Json) => p.ref),
    ['John.1.1'],
  );
  assert.ok(first.next);
});

test('occurrences return compact positions whose witness membership comes from passage', async () => {
  const all = await ok('occurrences', {
    key: 'lemma:καί',
    sources: ['tagnt', 'tahot'],
  });
  assert.equal(all.key, 'l:lemma:και');
  assert.deepEqual(all.none, ['tahot']);
  const hit = all.hits[0];
  assert.ok(!('c' in hit) && !('cw' in hit));
  assert.equal(hit.p.flatMap(([, list]: Json) => list).length, 3);
  assert.ok(
    hit.p.every(([, list]: Json) => list.every((p: Json) => p.length === 2)),
  );
  const john = await ok('passage', {
    refs: ['grk-na:John.7.53'],
    sources: ['tagnt'],
    context: 'none',
  });
  const verse = john.passages[0].texts[0].records[0];
  const [, index] = hit.p.find(([ch]: Json) => ch === 'John.7')[1][0];
  assert.ok(!(verse.w[index].w ?? verse.usual.w).includes('SBL'));
  assert.equal(
    (await ok('occurrences', {key: 'form:ἐν'})).hits[0].p[0][1][0][1],
    0,
  );
});

test('sources lists the catalogue and gives rights only on request', async () => {
  const body = await ok('sources', {kinds: ['text']});
  assert.deepEqual(
    body.sources.map((s: Json) => s.id),
    ['tahot', 'tagnt', 'syn-text', 'rahlfs'],
  );
  assert.ok(body.sources.every((s: Json) => !('rights' in s)));
  const one = await ok('sources', {ids: ['tbesh', 'absent']});
  assert.ok(one.sources[0].rights.license);
  assert.deepEqual(one.none, ['absent']);
});

test('a joined morphology code leads to the article of each part, from a verse and from the caller', async () => {
  const body = await ok('entries', {
    keys: ['morph-heb:HR/Ncfsa', 'morph-heb:HR/Xx', 'morph-grk:CONJ+N-NSM'],
  });
  assert.deepEqual(
    body.entries.map((e: Json) => [e.src, e.k]),
    [
      ['tehmc', 'morph-heb:HR'],
      ['tehmc', 'morph-heb:HNcfsa'],
      ['tegmc', 'morph-grk:CONJ'],
      ['tegmc', 'morph-grk:N-NSM'],
    ],
  );
  assert.deepEqual(body.missing, [['morph-heb:HXx', 'none']]);
  const verse = await ok('passage', {
    refs: ['Gen.1.1'],
    sources: ['tahot'],
    keys: true,
    ns: ['morph-heb'],
    context: 'none',
  });
  const keys = texts(verse, 'Gen.1.1')[0].keys.flat();
  assert.ok(keys.includes('morph-heb:HNcfsa'));
  assert.ok(keys.every((k: string) => !/[/\\]/.test(k)));
});

test('an extended Strong number falls back to the plain one only in sources that lack it', async () => {
  const sources = ['tbesh', 'bdb', 'tipnr', 'uw-tw'];
  const found = async (keys: string[]) => {
    const body = await ok('entries', {keys, sources});
    return [
      body.entries.map((e: Json) => [
        e.k,
        e.src,
        e.a.map((a: Json) => a.id ?? a),
      ]),
      body.missing ?? [],
    ];
  };
  // BDB has H1933A itself; for H0408G it only knows the plain number.
  assert.deepEqual(await found(['strong:H1933A', 'strong:H0408G']), [
    [
      ['strong:H1933A', 'bdb', ['bdb:e.ax.aa']],
      ['strong:H0408', 'bdb', ['bdb:a.dh.aa']],
    ],
    [],
  ]);
  // TBESH has H0001G and lists it under H0001 too: the plain number adds nothing.
  assert.deepEqual(await found(['strong:H0001G', 'strong:H9999Z']), [
    [['strong:H0001G', 'tbesh', ['strong:H0001G']]],
    [['strong:H9999Z', 'none']],
  ]);
  // A plain number that was requested keeps all its articles.
  const [both] = await found(['strong:H0001G', 'strong:H0001']);
  assert.deepEqual(
    both.map(([k]: string[]) => k),
    ['strong:H0001G', 'strong:H0001'],
  );
});

test('names and terms lead to individuals, places and word articles', async () => {
  const body = await ok('entries', {
    keys: ['subj:Aaron', 'subj:damascus', 'strong:H1834'],
  });
  const codes = await ok('entries', {
    keys: ['subj:morphology'],
  });
  assert.deepEqual(
    codes.entries.map((e: Json) => e.src),
    ['tehmc', 'tegmc'],
  );
  assert.deepEqual(
    body.entries.map((e: Json) => [e.k, e.src]),
    [
      ['subj:aaron', 'uw-tw'],
      ['subj:damascus', 'tipnr'],
      ['strong:H1834', 'tipnr'],
    ],
  );
  const links = await ok('links', {ref: 'Luke.10.39', sources: ['tipnr']});
  assert.deepEqual(
    links.links.map((l: Json) => l.rec.id),
    ['strong:G2976I'],
  );
});
