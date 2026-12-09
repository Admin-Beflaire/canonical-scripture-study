/** The committed recipes and manifests, and what a fetch of them leaves in the database and the
 *  private bucket, in the shape Data Preparation saves. Stored bytes are synthetic. */
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import type {
  InputRef,
  Recipe,
  RecipeUnit,
} from '../../services/maintenance/control/src/contracts.ts';
import {canonicalJson} from '../../services/maintenance/control/src/d1.ts';
import {GitHubActions} from '../../services/maintenance/control/src/github.ts';
import type {
  ObjectStore,
  RecordStore,
} from '../../services/maintenance/control/src/store.ts';
import {createHash} from 'node:crypto';
import {fakeGitHub} from './github.ts';
import {jobRoutes} from '../../services/maintenance/control/src/jobs.ts';
import {localD1} from './d1.ts';

const root = new URL('../../', import.meta.url);
const file = (path: string) =>
  JSON.parse(readFileSync(new URL(path, root), 'utf8'));

export interface AdmissionBlock {
  terms_basis: string;
  permitted_uses: string[];
  restrictions: string[];
  notices: string[];
  both_hosts_eligible: boolean;
  public_redistribution: string;
}
/** A committed fetch recipe, with the fields the tests read and change. */
export type RecipeFile = Recipe & {
  task_inputs: InputRef[];
  units: RecipeUnit[];
  parameters: {
    manifest?: string;
    component: string;
    commit: string;
    sha256?: string;
    byte_count: number;
    admission_record?: AdmissionBlock;
  };
};
export interface ManifestFile {
  source_revision: string;
  url: string;
  expected_sha256?: string;
  byte_count?: number;
  admission_record: AdmissionBlock;
}
export type Files = Record<string, unknown>;

export const recipeNames = (directory = 'collection/recipes/') =>
  readdirSync(new URL(directory, root))
    .filter(name => name.endsWith('.json'))
    .map(name => name.slice(0, -5));

export const recipeFile = (files: Files, name: string) =>
  (files[`collection/recipes/${name}.json`] ??
    files[`collection/recipes/target/${name}.json`]) as RecipeFile;
export const manifestFile = (files: Files, name: string) =>
  files[
    `collection/manifests/${recipeFile(files, name).parameters.manifest}`
  ] as ManifestFile;

/** These recipes, each acquire-only one with the manifest it names. */
export function committed(...names: string[]): Files {
  const files: Files = {};
  for (const name of names) {
    const path = existsSync(new URL(`collection/recipes/${name}.json`, root))
      ? `collection/recipes/${name}.json`
      : `collection/recipes/target/${name}.json`;
    files[path] = file(path);
    const {manifest} = recipeFile(files, name).parameters;
    if (manifest)
      files[`collection/manifests/${manifest}`] = file(
        `collection/manifests/${manifest}`,
      );
  }
  return files;
}

export function reader(files: Record<string, unknown>) {
  const server = fakeGitHub({recipes: files});
  const github = new GitHubActions(
    {repository: 'owner/app', token: 'synthetic-token'},
    server.fetcher,
  );
  return {server, github};
}

export function bucket() {
  const stored = new Map<string, number>();
  const objects: ObjectStore = {
    async list(prefix: string) {
      return {
        objects: [...stored]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, size]) => ({key, size})),
      };
    },
    async read() {
      return null;
    },
    async head(key) {
      return stored.get(key) ?? null;
    },
    async remove(keys: string[]) {
      for (const key of keys) stored.delete(key);
    },
  };
  return {stored, objects};
}

/** In-memory durable records with the create-if-absent rule of the real bucket. */
export function recordStore() {
  const files = new Map<string, string>();
  const {objects} = bucket();
  const store: RecordStore = {
    ...objects,
    async list(prefix: string) {
      return {
        objects: [...files]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, text]) => ({key, size: text.length})),
      };
    },
    async read(key: string) {
      return files.get(key) ?? null;
    },
    async head(key: string) {
      return files.has(key) ? files.get(key)!.length : null;
    },
    async remove(keys: string[]) {
      for (const key of keys) files.delete(key);
    },
    async create(key: string, text: string) {
      if (files.has(key)) return false;
      files.set(key, text);
      return true;
    },
  };
  return {files, store};
}

/** Control's environment over a fresh database and empty buckets. */
export function controlEnv(db = localD1()) {
  const {stored, objects} = bucket();
  const {files, store} = recordStore();
  // Private operation records are read from the same in-memory store.
  return {
    db,
    stored,
    files,
    records: store,
    objects,
    env: {db, records: store, objects: store},
  };
}

/** A registered source revision with one empty scope (no generation yet) that a build can stage into. */
/** An admitted, eligible synthetic source with nothing special. */
export const SYNTHETIC_ADMISSION: AdmissionBlock = {
  terms_basis: 'synthetic',
  permitted_uses: [],
  restrictions: [],
  notices: [],
  both_hosts_eligible: true,
  public_redistribution: 'not_allowed',
};

export function registerScope(
  db: ReturnType<typeof localD1>,
  id = 'scope-1',
  revision = 'rev-1',
) {
  saveSource(db, revision, 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
  db.sqlite
    .prepare('INSERT INTO scope(id, source_id, native_scope) VALUES (?, ?, ?)')
    .run(id, `${revision}:source`, 'n1');
}

const environments = new WeakMap<
  object,
  ReturnType<typeof controlEnv>['env']
>();
/** The same environment for the same database, so records written by one call are seen by the next. */
export function envFor(db: ReturnType<typeof localD1>) {
  if (!environments.has(db)) environments.set(db, controlEnv(db).env);
  return environments.get(db)!;
}

/** Posts one runner message to Control's job routes. */
export function jobSender(
  env: ReturnType<typeof envFor>,
  github: Parameters<typeof jobRoutes>[1],
) {
  const routes = jobRoutes(env, github);
  return (path: string, body: unknown) =>
    routes(
      new Request(`https://control.example.invalid${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
}

export const DIGEST = 'd'.repeat(64);
/** Three distinct digests and one open task, for the publication tests. */
export const [A, B, C] = ['a', 'b', 'c'].map(digit => digit.repeat(64));
export const TASK = {id: 'task-1', revision: 1};

/** The original a fetch recipe keeps, as its files state it. */
export function stated(files: Files, name: string) {
  const recipe = recipeFile(files, name);
  const p = recipe.parameters;
  if (!p.manifest)
    return {
      revision: recipe.task_inputs[1].id,
      component: p.component,
      digest: p.sha256!,
      size: p.byte_count,
      file: `${p.component}.txt`,
      details: {commit: p.commit, licence: 'synthetic', base_text: 'synthetic'},
      admission: p.admission_record!,
    };
  const manifest = manifestFile(files, name);
  const revision = manifest.source_revision;
  const digest = manifest.expected_sha256 ?? DIGEST;
  const size = manifest.byte_count ?? 7;
  return {
    revision,
    component: 'archive',
    digest,
    size,
    file: 'original',
    details: {
      sha256: digest,
      byte_count: size,
      locator: `originals/${revision}/${digest}/original`,
      upstream_basis: 'etag:synthetic',
      url: manifest.url,
    },
    admission: manifest.admission_record,
  };
}

type Database = ReturnType<typeof localD1>;

/** The registered component of a source revision, with the identity of exactly its pinned bytes. */
export function saveSource(
  db: Database,
  revision: string,
  component: string,
  identity: string,
  admission: AdmissionBlock,
) {
  db.sqlite
    .prepare(
      `INSERT INTO source(id, source_key, work_id, edition_id, representation_id, kind,
      languages_json, native_scheme, attribution_json) SELECT ?, ?, 'w', 'e', 'r', 'synthetic', '[]', 'synthetic', '{}' WHERE NOT EXISTS (SELECT 1 FROM source WHERE id=?)`,
    )
    .run(`${revision}:source`, revision, `${revision}:source`);
  db.sqlite
    .prepare(
      `INSERT INTO source_component(id, source_id, source_revision_id, component, origin, input_identity,
      attribution_json, terms_basis, notices_json, restrictions_json, admission_ref, retention_allowed,
      preparation_allowed, both_hosts_eligible, public_redistribution, visibility)
    VALUES (?, ?, ?, ?, 'synthetic', ?, '{}', ?, ?, ?, 'synthetic-admission', 1, 1, ?, ?, 'study')`,
    )
    .run(
      `${revision}:${component}`,
      `${revision}:source`,
      revision,
      component,
      identity,
      admission.terms_basis,
      JSON.stringify(admission.notices),
      JSON.stringify(admission.restrictions),
      admission.both_hosts_eligible ? 1 : 0,
      admission.public_redistribution,
    );
}

const identityOf = (locator: string, sha256: string, byte_count: number) =>
  createHash('sha256')
    .update(canonicalJson({locator, sha256, byte_count}))
    .digest('hex');

/** Save the records and the kept original of one fetch recipe. */
export function fetched(
  db: Database,
  stored: Map<string, number>,
  files: Files,
  name: string,
  pin: {component?: string; identity?: string} = {},
) {
  const source = stated(files, name);
  const key = `originals/${source.revision}/${source.digest}/${source.file}`;
  saveSource(
    db,
    source.revision,
    pin.component ?? source.component,
    pin.identity ?? identityOf(key, source.digest, source.size),
    source.admission,
  );
  stored.set(key, source.size);
  return {...source, key};
}
