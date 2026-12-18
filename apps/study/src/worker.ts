/**
 * The Study Worker's fetch handling (Study MCP §2.2): `/mcp` only, the shared
 * assertion check before any MCP handling, the check identity limited to
 * connection methods, and a stateless MCP server.
 */
import {createMcpHandler} from '@modelcontextprotocol/server';
import {
  FORBIDDEN_RPC,
  permitsMethod,
  verifyIdentity,
  type AccessSettings,
} from '@css/platform/src/index.ts';
import type {JWTVerifyGetKey} from 'jose';
import pkg from '../package.json' with {type: 'json'};
import type {Deps} from './context.ts';
import {errorCategory} from './db.ts';
import {studyServer} from './tools.ts';

export interface Env extends AccessSettings {
  INSTANCE: string;
  TEXT_DB: D1Database;
  SAIDS_DB: D1Database;
  EVIDENCE: R2Bucket;
}

/** Bound for one request: arguments and a cursor within their limits, with the JSON-RPC envelope. */
const MAX_BODY = 64 * 1024;

const log = (line: Record<string, unknown>) =>
  console.log(JSON.stringify(line));

export const deps = (env: Env): Deps => ({
  text: env.TEXT_DB,
  saids: env.SAIDS_DB,
  evidence: env.EVIDENCE,
  log,
});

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

const forbidden = (id: unknown) =>
  Response.json({
    jsonrpc: '2.0',
    id,
    error: {code: FORBIDDEN_RPC, message: 'Forbidden'},
  });

export function createWorker(
  options: {keys?: JWTVerifyGetKey; deps?: (env: Env) => Deps} = {},
) {
  const make = options.deps ?? deps;
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      if (new URL(request.url).pathname !== '/mcp')
        return new Response('Not found', {status: 404});
      const identity = await verifyIdentity(request, env, options.keys);
      if (!identity) {
        log({component: 'study', stage: 'access', outcome: 'refused'});
        return new Response('Forbidden', {status: 403});
      }
      if (identity === 'check' && request.method === 'POST') {
        if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY)
          return forbidden(null);
        const {method, id = null} = await rpc(request);
        if (typeof method !== 'string' || !permitsMethod(identity, method)) {
          log({component: 'study', stage: 'access', outcome: 'check refused'});
          return forbidden(id);
        }
      }
      const handler = createMcpHandler(
        () => studyServer(make(env), pkg.version),
        {
          legacy: 'stateless',
          maxRequestBodySize: MAX_BODY,
          onerror: error =>
            log({
              component: 'study',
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
