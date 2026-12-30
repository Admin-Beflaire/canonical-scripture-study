/** In-memory R2, SQLite D1 from the real migrations and fixture upstreams for the preparation tests. */
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import type {IndexDatabase} from '@css/contracts/src/data/index.ts';
import type {Step} from '@css/control/registry';
import type {Sql} from '@css/control/tasks';
import {upstream} from '../src/clients/http.ts';
import {EXTRACT_BYTES} from '../src/config.ts';
import {md5} from '../src/common/keys.ts';
import {loadLicences} from '../src/common/licences.ts';
import {NRSVA} from '../src/common/nrsva.ts';
import {newCounters} from '../src/context.ts';
import type {Bucket, Context, Rec, SourceModule} from '../src/context.ts';
import {HANDLERS} from '../src/handlers.ts';
import {MODULES} from '../src/modules.ts';

const root = new URL('../../', import.meta.url);
export const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`preparation/test/fixtures/${name}`, root)),
  );

/** A bucket in memory; `failPut` makes the n-th following put throw, as an interrupted run. */
export function memBucket() {
  const objects = new Map<string, Uint8Array>();
  let failIn = 0;
  const bucket: Bucket & {objects: typeof objects; failPut(n: number): void} = {
    objects,
    failPut(n) {
      failIn = n;
    },
    async get(key) {
      return objects.get(key) ?? null;
    },
    async put(key, body) {
      if (failIn && --failIn === 0) throw new Error('interrupted');
      objects.set(key, new Uint8Array(body));
    },
    async delete(key) {
      objects.delete(key);
    },
    async list(prefix) {
      return [...objects.keys()]
        .filter(key => key.startsWith(prefix))
        .sort()
        .map(key => ({key, etag: md5(objects.get(key)!)}));
    },
  };
  return bucket;
}

/** A migrated database as wrangler leaves it, with `d1_migrations`. */
export function database(name: 'text' | 'saids' | 'control') {
  const db = new DatabaseSync(':memory:');
  const files = readdirSync(new URL(`migrations/${name}/`, root))
    .filter(f => f.endsWith('.sql'))
    .sort();
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
  for (const file of files) {
    db.exec(readFileSync(new URL(`migrations/${name}/${file}`, root), 'utf8'));
    db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
  }
  const index: IndexDatabase & Sql = {
    async read(sql, params) {
      return db
        .prepare(sql)
        .all(...(params as SQLInputValue[])) as Rec[] as never;
    },
    async write(sql, params) {
      db.prepare(sql).run(...(params as SQLInputValue[]));
    },
    async run(sql, params) {
      return Number(
        db.prepare(sql).run(...(params as SQLInputValue[])).changes,
      );
    },
    async all<T>(sql: string, params: unknown[]) {
      return db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
    },
  };
  return {db, index};
}

export const FIXTURES: Record<string, string> = {
  'tahot-gen-deu.txt': 'tahot-excerpt.txt',
  'tagnt-mat-jhn.txt': 'tagnt-excerpt.txt',
  'tbesh.txt': 'tbesh-excerpt.txt',
  'tbesg.txt': 'tbesg-excerpt.txt',
  'tehmc.txt': 'tehmc-excerpt.txt',
  'tegmc.txt': 'tegmc-excerpt.txt',
  'tflsj-0-5624.txt': 'tflsj-excerpt.txt',
  'tflsj-extra.txt': 'tflsj-extra-excerpt.txt',
  'tipnr.txt': 'tipnr-excerpt.txt',
  'brown-driver-briggs.xml': 'bdb-excerpt.xml',
  'lexical-index.xml': 'lexical-index-excerpt.xml',
  'hebrew-strong.xml': 'hebrew-strong-excerpt.xml',
  'cross-references.zip': 'cross-references.zip',
  'tn_GEN.tsv': 'tn-gen-excerpt.tsv',
  'tn_JHN.tsv': 'tn-jhn-excerpt.tsv',
  'en_tw.zip': 'en-tw-excerpt.zip',
  'TyndaleOpenBibleDictionary.zip': 'tyndale-dictionary-excerpt.zip',
  'tyndale_open-studynotes.zip': 'tyndale-notes-excerpt.zip',
  'ubs-hebrew.json': 'ubs-hebrew-excerpt.json',
  'fauna.xml': 'ubs-fauna-excerpt.xml',
  'flora.xml': 'ubs-flora-excerpt.xml',
  'realia.xml': 'ubs-realia-excerpt.xml',
  'tlg001-eng.xml': 'josephus-ant-eng-excerpt.xml',
  'tlg001-grc.xml': 'josephus-ant-grc-excerpt.xml',
};

/** Upstream responses by URL: each declared input serves its fixture; `routes` adds or overrides. */
export function upstreams(routes: Map<string, () => Response> = new Map()) {
  for (const module of MODULES.values())
    for (const input of module.source.inputs)
      if (input.url && FIXTURES[input.name] && !routes.has(input.url)) {
        const name = FIXTURES[input.name];
        routes.set(input.url, () => new Response(fixture(name)));
      }
  const requested: string[] = [];
  const fetcher = (async (url: URL | string) => {
    requested.push(String(url));
    const route = routes.get(String(url));
    return route ? route() : new Response('missing', {status: 404});
  }) as typeof fetch;
  return {routes, requested, fetch: upstream(fetcher, [0, 0, 0])};
}

/** Only the declared input that has a fixture, for an `acquire` of part of a source. */
export const firstInput = (id: string) => {
  const input = MODULES.get(id)!.source.inputs.find(i => FIXTURES[i.name])!;
  return {files: [{name: input.name, url: input.url!}]};
};

/** The two admitted excerpt inputs, and the synthetic Psalm heading reference map. */
export const notesInputs = {
  files: MODULES.get('uw-tn')!.source.inputs.filter(i => FIXTURES[i.name]),
};
export const notesScheme = {
  scheme: 'eng-uw-tn',
  name: 'Translation Notes',
  basis: 'Fixture',
  tok: 'reference-only',
  set: [{n: 'Ps.90.0', r: null, by: 'CSS-AI'}],
};

/** Synthetic provider records under the stems the pilot modules name. */
export const LICENCES = loadLicences(
  new URL('preparation/test/fixtures/licences/', root),
);

/** Existing excerpt tests exercise unlinked texts unless they supply a division explicitly. */
export const FIXTURE_MODULES: ReadonlyMap<string, SourceModule> = new Map(
  [...MODULES].map(([id, module]) => [
    id,
    module.source.division
      ? {...module, source: {...module.source, division: undefined}}
      : module,
  ]),
);

export function instance(
  modules: ReadonlyMap<string, SourceModule> = FIXTURE_MODULES,
) {
  const evidence = memBucket();
  const maintenance = memBucket();
  const text = database('text');
  const saids = database('saids');
  const web = upstreams();
  let day = 0;
  const ctx: Context = {
    instance: 'test',
    commit: 'a'.repeat(40),
    task: 't-20261218-00000000',
    cutoff: '2026-12-18T00:00:00Z',
    now: () => new Date(Date.UTC(2026, 11, 18 + day, 12)),
    evidence,
    maintenance,
    text: text.index,
    saids: saids.index,
    fetch: web.fetch,
    modules,
    licences: LICENCES,
    divisionFile: () => null,
    list: NRSVA,
    counters: newCounters(),
    room: EXTRACT_BYTES,
  };
  /** Run one step as the runner does, with fresh counters; returns its extra result fields. */
  const step = async (op: Step['op'], source?: string, args: Rec = {}) => {
    ctx.counters = newCounters();
    return (
      (await HANDLERS[op](ctx, {op, ...(source ? {source} : {}), args})) ?? {}
    );
  };
  const manifest = (id: string) => {
    const bytes = maintenance.objects.get(`backup/sources/${id}/manifest.json`);
    return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as Rec) : null;
  };
  const present = (id: string, db = text.db) =>
    db.prepare('SELECT count(*) AS n FROM source WHERE id = ?').get(id)!.n ===
    1;
  return {
    ctx,
    step,
    manifest,
    present,
    evidence,
    maintenance,
    text,
    saids,
    web,
    nextDay: () => day++,
  };
}

export const ADMISSION = 'https://example.org/decisions/1';
