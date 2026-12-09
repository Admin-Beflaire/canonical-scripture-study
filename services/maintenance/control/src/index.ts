import {
  protectedWorker,
  protocolHandler,
  type AccessSettings,
} from '../../../../packages/shared/src/platform.ts';
import type {Env} from './attempt.ts';
import type {D1Database} from './d1.ts';
import {tidyObjects} from './cleanup.ts';
import {GitHubActions} from './github.ts';
import {jobRoutes} from './jobs.ts';
import {controlServer} from './mcp.ts';
import {continueOpen} from './progress.ts';
import type {ObjectStore, RecordStore} from './store.ts';

type Bucket = {
  list(options: {prefix: string; cursor?: string; limit: number}): Promise<{
    objects: Array<{key: string; size: number}>;
    truncated: boolean;
    cursor?: string;
  }>;
  get(key: string): Promise<{size: number; text(): Promise<string>} | null>;
  head(key: string): Promise<{size: number} | null>;
  put(
    key: string,
    value: string,
    options?: {onlyIf?: {etagDoesNotMatch: string}},
  ): Promise<unknown | null>;
  delete(keys: string[]): Promise<void>;
};
type ControlSettings = AccessSettings & {
  DATA_DB?: D1Database;
  PRIVATE_OBJECTS?: Bucket;
  INPUT_OBJECTS?: Bucket;
  GITHUB_REPOSITORY?: string;
  PREPARATION_DISPATCH_TOKEN?: string;
  CANDIDATE_PROGRESSION_ONLY?: boolean;
};

/** A private bucket as the read side Control uses: listing, exact-size reads and sizes. */
function store(bucket: Bucket): ObjectStore {
  return {
    async list(prefix, cursor) {
      const page = await bucket.list({
        prefix,
        limit: 1000,
        ...(cursor ? {cursor} : {}),
      });
      return {
        objects: page.objects.map(item => ({key: item.key, size: item.size})),
        ...(page.truncated && page.cursor ? {cursor: page.cursor} : {}),
      };
    },
    async read(key, expectedBytes) {
      const object = await bucket.get(key);
      return object?.size === expectedBytes ? object.text() : null;
    },
    async head(key) {
      return (await bucket.head(key))?.size ?? null;
    },
    remove: keys => bucket.delete(keys),
  };
}

/** The retained-input bucket also holds Control's immutable private records, created only if the
 *  key is free. Without it Control cannot decide or recover a publication. */
function records(bucket: Bucket): RecordStore {
  return {
    ...store(bucket),
    async create(key, text) {
      return (
        (await bucket.put(key, text, {onlyIf: {etagDoesNotMatch: '*'}})) !==
        null
      );
    },
  };
}

/** What Control needs to change anything: the database and the retained-input bucket. */
function environment(settings: ControlSettings): Env | null {
  if (!settings.DATA_DB || !settings.INPUT_OBJECTS) return null;
  return {
    db: settings.DATA_DB,
    records: records(settings.INPUT_OBJECTS),
    objects: settings.PRIVATE_OBJECTS ? store(settings.PRIVATE_OBJECTS) : null,
  };
}

/** Dispatch is optional: without the PREPARATION_DISPATCH_TOKEN secret (GITHUB_REPOSITORY is a plain
 *  configuration value), tasks are recorded but not dispatched. */
function github(settings: ControlSettings): GitHubActions | null {
  if (!settings.GITHUB_REPOSITORY || !settings.PREPARATION_DISPATCH_TOKEN)
    return null;
  try {
    return new GitHubActions({
      repository: settings.GITHUB_REPOSITORY,
      token: settings.PREPARATION_DISPATCH_TOKEN,
    });
  } catch {
    return null;
  }
}

/** The single Maintenance MCP and the preparation runner's internal job routes.
 *  Platform authenticates both before either handler runs. */
const worker = protectedWorker('control', {
  host(request, settings, identity) {
    const config = settings as ControlSettings;
    const env = environment(config);
    if (!env)
      return Promise.resolve(new Response('Unavailable', {status: 503}));
    return protocolHandler(
      () =>
        controlServer(
          env,
          identity.email,
          settings.ENHANCEMENTS,
          github(config),
        ),
      settings.ENHANCEMENTS,
    ).fetch(request);
  },
  job(request, settings) {
    const config = settings as ControlSettings;
    const env = environment(config);
    if (!env)
      return Promise.resolve(new Response('Unavailable', {status: 503}));
    return jobRoutes(env, github(config))(request);
  },
});

/** The provider invokes this independently of the authenticated HTTP routes: one bounded round of
 *  object cleanup and of continuing open tasks. */
export default {
  ...worker,
  async scheduled(_event: unknown, settings: ControlSettings): Promise<void> {
    const env = environment(settings);
    if (!env) return;
    if (!settings.CANDIDATE_PROGRESSION_ONLY) await tidyObjects(env);
    await continueOpen(env, github(settings));
  },
};
