/** Local SQLite, a fake GitHub, a manifest bucket and signed Access assertions for the Control tests. */
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import {
  createLocalJWKSet,
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  SignJWT,
} from 'jose';
import {clearTokenCache, GitHub} from '../src/github.ts';
import type {ManifestBucket} from '../src/sources.ts';
import type {Sql} from '../src/tasks.ts';
import {controlCode, type Deps} from '../src/tools.ts';
import {createWorker, type Env} from '../src/worker.ts';

const root = new URL('../../../', import.meta.url);
export const guidance = readFileSync(
  new URL('apps/control/guidance/maintenance.md', root),
  'utf8',
);
export const migrations = readdirSync(new URL('migrations/control/', root))
  .filter(name => name.endsWith('.sql'))
  .sort();

/** The control database as wrangler leaves it: the schema and its applied migrations. */
export function controlDb(head = migrations.at(-1)!) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
  for (const name of migrations)
    db.exec(readFileSync(new URL(`migrations/control/${name}`, root), 'utf8'));
  db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(head);
  const sql: Sql = {
    async run(text, params) {
      return Number(
        db.prepare(text).run(...(params as SQLInputValue[])).changes,
      );
    },
    async all<T>(text: string, params: unknown[]) {
      return db.prepare(text).all(...(params as SQLInputValue[])) as T[];
    },
  };
  return {db, sql};
}

export interface FakeRun {
  status: string;
  conclusion?: string | null;
}

/** GitHub's App token, dispatch, run and cancel endpoints, with what Control asked for. */
export function fakeGitHub() {
  const state = {
    dispatch: {status: 200, runId: 101} as
      {status: number; runId?: number} | 'network',
    runs: new Map<number, FakeRun>(),
    /** Runs while GitHub answers a run read, to interleave task writes. */
    onRunRead: undefined as ((id: number) => Promise<void>) | undefined,
    cancelStatus: 202,
    dispatched: [] as {instance: string; task_id: string}[],
    cancelled: [] as number[],
  };
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname;
    if (path.endsWith('/access_tokens'))
      return Response.json(
        {token: 'installation-token', expires_at: '2099-01-01T00:00:00Z'},
        {status: 201},
      );
    if (path.endsWith('/dispatches')) {
      state.dispatched.push(JSON.parse(String(init!.body)).inputs);
      if (state.dispatch === 'network') throw new TypeError('network lost');
      const {status, runId} = state.dispatch;
      return Response.json(
        runId ? {workflow_run_id: runId, run_url: 'x', html_url: 'x'} : {},
        {status},
      );
    }
    const match = /\/actions\/runs\/(\d+)(\/cancel)?$/.exec(path);
    if (match) {
      const id = Number(match[1]);
      if (match[2]) {
        state.cancelled.push(id);
        return new Response(null, {status: state.cancelStatus});
      }
      await state.onRunRead?.(id);
      const run = state.runs.get(id);
      return run
        ? Response.json({
            status: run.status,
            conclusion: run.conclusion ?? null,
            run_attempt: 1,
            html_url: `https://github.example.invalid/runs/${id}`,
          })
        : new Response(null, {status: 404});
    }
    return new Response(null, {status: 404});
  };
  return {state, fetcher: fetcher as typeof fetch};
}

export function bucket(objects: Record<string, unknown>): ManifestBucket {
  return {
    async get(key) {
      return key in objects
        ? {text: async () => JSON.stringify(objects[key])}
        : null;
    },
    async list({prefix, delimiter}) {
      const prefixes = new Set(
        Object.keys(objects)
          .filter(key => key.startsWith(prefix))
          .map(
            key =>
              prefix + key.slice(prefix.length).split(delimiter)[0] + delimiter,
          ),
      );
      return {delimitedPrefixes: [...prefixes].sort(), truncated: false};
    },
  };
}

const pair = await generateKeyPair('RS256', {extractable: true});
const appKey = await exportPKCS8(pair.privateKey);
const keys = createLocalJWKSet({
  keys: [{...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256'}],
});

export const settings = {
  INSTANCE: 'test',
  ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
  ACCESS_AUD: 'control',
  CHECK_CLIENT_ID: 'check.access',
  GITHUB_REPOSITORY: 'owner/app',
  GITHUB_APP_ID: '1',
  GITHUB_APP_INSTALLATION_ID: '2',
  GITHUB_APP_PRIVATE_KEY: appKey,
};

export async function assertion(claims: Record<string, string>) {
  return new SignJWT(claims)
    .setProtectedHeader({alg: 'RS256', kid: 'k'})
    .setIssuer(`https://${settings.ACCESS_TEAM_DOMAIN}`)
    .setAudience(settings.ACCESS_AUD)
    .setExpirationTime('5m')
    .sign(pair.privateKey);
}

/** A Control Worker over local stores; `call` sends one JSON-RPC request as the owner. */
export async function control(
  options: {
    head?: string;
    key?: string | null;
    objects?: Record<string, unknown>;
    wrapSql?: (sql: Sql) => Sql;
  } = {},
) {
  clearTokenCache();
  const {db, sql} = controlDb(options.head);
  const github = fakeGitHub();
  const env = {
    ...settings,
    ...(options.key === null
      ? {GITHUB_APP_PRIVATE_KEY: undefined}
      : options.key
        ? {GITHUB_APP_PRIVATE_KEY: options.key}
        : {}),
  } as unknown as Env;
  const logs: Record<string, unknown>[] = [];
  const deps = (): Deps => ({
    instance: env.INSTANCE,
    sql: options.wrapSql ? options.wrapSql(sql) : sql,
    bucket: bucket(options.objects ?? {}),
    github: () => new GitHub(env, github.fetcher),
    log: line => logs.push(line),
  });
  const worker = createWorker(guidance, {keys, deps});
  const owner = await assertion({email: 'admin@example.invalid'});
  let id = 0;
  async function rpc(method: string, params: object = {}, token = owner) {
    const response = await worker.fetch(
      new Request('https://control.example.invalid/mcp', {
        method: 'POST',
        headers: {
          'Cf-Access-Jwt-Assertion': token,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({jsonrpc: '2.0', id: ++id, method, params}),
      }),
      env,
    );
    return {status: response.status, body: await response.text()};
  }
  /** A tool call's structured result, with `isError`. */
  async function call(
    name: string,
    args: object = {},
  ): Promise<Record<string, unknown>> {
    // State-changing tools carry the current guidance code unless the test supplies its own.
    const gated =
      ['start_task', 'cancel_task'].includes(name) && !('code' in args);
    let supplied = gated ? {...args, code: await controlCode(guidance)} : args;
    // A start confirms the current plan of its input unless the test supplies one.
    if (name === 'start_task' && !('plan' in args)) {
      const input: Record<string, unknown> = {...args};
      delete input.code;
      const planned = await call('plan_task', input);
      if (typeof planned.plan === 'string')
        supplied = {...supplied, plan: planned.plan};
    }
    const {body} = await rpc('tools/call', {name, arguments: supplied});
    const message = JSON.parse(
      body.startsWith('{') ? body : body.split('data: ')[1],
    ) as {
      result: {structuredContent: Record<string, unknown>; isError?: boolean};
    };
    return {
      ...message.result.structuredContent,
      isError: message.result.isError ?? false,
    };
  }
  return {db, sql, github: github.state, worker, env, rpc, call, logs};
}
