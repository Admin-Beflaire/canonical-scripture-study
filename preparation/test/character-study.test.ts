import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LOOKUPS} from '@css/contracts/src/data/index.ts';
import {upstream} from '../src/clients/http.ts';
import {sha256} from '../src/common/keys.ts';
import {ARTICLE_REPOSITORY} from '../src/config.ts';
import {MODULES} from '../src/modules.ts';
import {adapter} from '../sources/character-study/adapter.ts';
import {ADMISSION, instance} from './harness.ts';

const id = 'character-study';
const STUDY = 'gods-character.en.md';
const ADDITIONS = 'character-additions.json';
const bytes = (value: string) => new TextEncoder().encode(value);

const attribute = (n: number) =>
  [
    `## ${n}. Attribute ${n}`,
    '',
    '> **Genesis 1:1 (excerpt)**',
    '> “RESTRICTED SENTINEL.”',
    '',
    'Exposition (John 14:16–17, 26; 15:26).',
    '',
  ].join('\n');
const study = [
  '---',
  'title: "Synthetic"',
  '---',
  '',
  '## Introduction',
  '',
  'Opening. For a broader introduction, see [Another page](/who-god-is/).',
  '',
  attribute(1),
  attribute(2),
  '## Summary',
  '',
  'Closing.',
  '',
].join('\n');
const additions = {
  additions_format: 'character-additions/1',
  name: "God's Character",
  version: '0.3',
  governing_principle: 'Test concluded interpretations for consistency.',
  attributes: [
    {
      attribute: 'Attribute 1',
      interpretive_significance: 'First significance.',
      references: ['1 Cor 8:6', 'James 1:13', 'Gen 1:1'],
    },
    {
      attribute: 'Attribute 2',
      interpretive_significance: 'Second significance.',
      references: [],
    },
  ],
};
const inputs = (markdown = study, added: object = additions) =>
  new Map([
    [STUDY, bytes(markdown)],
    [ADDITIONS, bytes(JSON.stringify(added))],
  ]);

const url = (name: string) =>
  MODULES.get(id)!.source.inputs.find(input => input.name === name)!.url!;

const BODY = `## Governing principle (added)

Test concluded interpretations for consistency.

## Introduction

Opening.

## 1. Attribute 1

**Genesis 1:1 (excerpt)**

Exposition (John 14:16–17, 26; 15:26).

**Interpretive significance (added):** First significance.

**Further references (added):** 1 Cor 8:6; James 1:13; Gen 1:1

## 2. Attribute 2

**Genesis 1:1 (excerpt)**

Exposition (John 14:16–17, 26; 15:26).

**Interpretive significance (added):** Second significance.

## Summary

Closing.`;

test('character study transforms the pinned article and additions into one reference', async () => {
  const t = instance();
  const files = inputs();
  await t.step('register', id, {
    admission: ADMISSION,
    version: '0.3',
    pins: [...files].map(([name, data]) => ({name, sha256: sha256(data)})),
  });
  const serve = (name: string, data: Uint8Array) =>
    t.web.routes.set(url(name), () => new Response(new Uint8Array(data)));
  for (const [name, data] of files) serve(name, data);
  serve(STUDY, bytes('changed article'));
  await assert.rejects(t.step('acquire', id), /approved pin/);
  serve(STUDY, files.get(STUDY)!);
  for (const op of ['acquire', 'prepare', 'check', 'index'] as const)
    await t.step(op, id);

  const stored = new TextDecoder()
    .decode(t.evidence.objects.get(`art/${id}/reference.ndjson`)!)
    .trim()
    .split('\n');
  assert.equal(stored.length, 1);
  const record = JSON.parse(stored[0]);
  assert.equal(record.id, 'character:reference');
  assert.equal(record.b, BODY);
  assert.deepEqual(
    record.refs.map((ref: {n: unknown}) => ref.n),
    [
      'Gen.1.1',
      ['John.14.16', 'John.14.17'],
      'John.14.26',
      'John.15.26',
      '1Cor.8.6',
      'Jas.1.13',
    ],
  );
  const found = t.saids.db
    .prepare(LOOKUPS.L5)
    .all(JSON.stringify([id]), JSON.stringify(['character:reference']), 0);
  assert.equal(found.length, 1);
});

test('the next approved version updates the study in place, although its edition names the version', async () => {
  const t = instance();
  const approve = (version: string) => {
    const files = inputs(study, {...additions, version});
    for (const [name, data] of files)
      t.web.routes.set(url(name), () => new Response(new Uint8Array(data)));
    return {
      admission: ADMISSION,
      version,
      pins: [...files].map(([name, data]) => ({name, sha256: sha256(data)})),
    };
  };
  const edition = (version: string) => {
    const module = MODULES.get(id)!;
    const identity = {...module.source.identity, edition: `Version ${version}`};
    t.ctx.modules = new Map([
      ...MODULES,
      [id, {...module, source: {...module.source, identity}}],
    ]);
  };
  const load = async () => {
    await t.step('acquire', id, {fresh: true});
    for (const op of ['prepare', 'check', 'index'] as const)
      await t.step(op, id);
  };
  edition('1');
  await t.step('register', id, approve('1'));
  await load();
  const {no} = t.manifest(id)!;
  edition('2');
  await assert.rejects(t.step('register', id, {}), /another kind or edition/i);
  // The earlier approval under the new name keeps nothing published.
  await t.step('register', id, approve('1'));
  assert.equal(t.manifest(id)!.indexed, null);
  await assert.rejects(t.step('index', id));
  await t.step('register', id, approve('2'));
  await load();
  assert.partialDeepStrictEqual(t.manifest(id), {
    no,
    identity: {edition: 'Version 2'},
    approved: {version: '2'},
    acceptance: {result: 'passed'},
  });
});

test('character study check detects a changed record', () => {
  const elements = adapter.read(inputs());
  const stored = new Map(
    adapter
      .map(elements)
      .map(({key, records}) => [key, records.map(r => r.record)]),
  );
  assert.deepEqual(adapter.check(elements, stored), []);
  stored.get(`art/${id}/reference.ndjson`)![0].b = 'changed';
  assert.ok(adapter.check(elements, stored).length);
});

test('character study refuses unfiltered quotations and mismatched additions', () => {
  assert.throws(
    () => adapter.read(inputs(study.replace('> “', '> '))),
    /quotation layout/,
  );
  assert.throws(
    () => adapter.read(inputs(study.replace('(/who-god-is/)', '(/other/)'))),
    /site-relative link/,
  );
  assert.throws(
    () => adapter.read(inputs(study.replace('2. Attribute 2', '2. Renamed'))),
    /published attribute 2/,
  );
  const [first] = additions.attributes;
  assert.throws(
    () => adapter.read(inputs(study, {...additions, attributes: [first]})),
    /do not cover/,
  );
});

test('the article token goes only to its repository and is required there', async () => {
  const sent: [string, string | null][] = [];
  const elsewhere = 'https://raw.githubusercontent.com/moved';
  const fetcher = (async (target: URL, init: RequestInit) => {
    sent.push([target.href, new Headers(init.headers).get('authorization')]);
    return target.href === url(STUDY)
      ? new Response(null, {status: 302, headers: {location: elsewhere}})
      : new Response('body');
  }) as typeof fetch;
  const admitted = [url(STUDY), elsewhere].map(u => new URL(u).origin);
  const get = upstream(fetcher, [], {
    prefix: ARTICLE_REPOSITORY,
    token: 'secret',
  });
  await get(url(STUDY), admitted);
  await get(url(ADDITIONS), admitted);
  assert.deepEqual(sent, [
    [url(STUDY), 'Bearer secret'],
    [elsewhere, null],
    [url(ADDITIONS), null],
  ]);
  const unset = upstream(fetcher, [], {prefix: ARTICLE_REPOSITORY, token: ''});
  await assert.rejects(unset(url(STUDY), admitted), /not configured/);
  assert.equal(sent.length, 3);
});
