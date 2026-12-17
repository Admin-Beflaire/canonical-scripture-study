/**
 * The Control Worker's fetch handling (Control MCP and Task Execution §2.1):
 * `/mcp` only, the shared assertion check before any MCP handling, the check
 * identity limited to connection methods, and a stateless MCP server.
 */
import {createMcpHandler} from '@modelcontextprotocol/server';
import {
  FORBIDDEN_RPC,
  permitsMethod,
  verifyIdentity,
  type AccessSettings,
} from '@css/platform/src/index.ts';
import type {JWTVerifyGetKey} from 'jose';
import {GitHub, type GitHubSettings} from './github.ts';
import type {ManifestBucket} from './sources.ts';
import type {Sql} from './tasks.ts';
import {controlServer, errorCategory, type Deps} from './tools.ts';

export interface Env extends AccessSettings, GitHubSettings {
  INSTANCE: string;
  CONTROL_DB: D1Database;
  MAINTENANCE: R2Bucket;
}

/** Bound for one request: a task of 256 KiB plus its JSON-RPC envelope. */
const MAX_BODY = 384 * 1024;

const log = (line: Record<string, unknown>) =>
  console.log(JSON.stringify(line));

export function d1Sql(db: D1Database): Sql {
  return {
    async run(sql, params) {
      return (
        await db
          .prepare(sql)
          .bind(...params)
          .run()
      ).meta.changes;
    },
    async all<T>(sql: string, params: unknown[]) {
      return (
        await db
          .prepare(sql)
          .bind(...params)
          .all<T>()
      ).results;
    },
  };
}

export function deps(env: Env): Deps {
  return {
    instance: env.INSTANCE,
    sql: d1Sql(env.CONTROL_DB),
    bucket: env.MAINTENANCE as unknown as ManifestBucket,
    github: () => new GitHub(env),
    log,
  };
}

/** The single JSON-RPC request of a check-identity call; a batch or invalid body has no method. */
async function rpc(
  request: Request,
): Promise<{method?: unknown; id?: unknown}> {
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as {method?: unknown; id?: unknown} | null;
  return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
}

function forbidden(id: unknown) {
  return Response.json({
    jsonrpc: '2.0',
    id,
    error: {code: FORBIDDEN_RPC, message: 'Forbidden'},
  });
}

export function createWorker(
  guidance: string,
  options: {keys?: JWTVerifyGetKey; deps?: (env: Env) => Deps} = {},
) {
  const make = options.deps ?? deps;
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      if (new URL(request.url).pathname !== '/mcp')
        return new Response('Not found', {status: 404});
      const identity = await verifyIdentity(request, env, options.keys);
      if (!identity) {
        log({component: 'control', stage: 'access', outcome: 'refused'});
        return new Response('Forbidden', {status: 403});
      }
      if (identity === 'check' && request.method === 'POST') {
        if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY)
          return forbidden(null);
        const {method, id = null} = await rpc(request);
        if (typeof method !== 'string' || !permitsMethod(identity, method)) {
          log({
            component: 'control',
            stage: 'access',
            outcome: 'check refused',
          });
          return forbidden(id);
        }
      }
      const handler = createMcpHandler(
        () => controlServer(make(env), guidance),
        {
          legacy: 'stateless',
          maxRequestBodySize: MAX_BODY,
          onerror: error =>
            log({
              component: 'control',
              stage: 'mcp',
              outcome: 'error',
              reason: errorCategory(error),
            }),
        },
      );
      return handler.fetch(request);
    },
  };
}
