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
import type {Guidance} from './guidance.ts';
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

/** The request body, read up to MAX_BODY bytes; null when it is longer, whatever its declared length. */
async function boundedBody(
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY)
    return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BODY) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  }
  const body = new Uint8Array(new ArrayBuffer(size));
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return body;
}

/** The single JSON-RPC request of a check-identity call; a batch or invalid body has no method. */
function rpc(body: Uint8Array): {method?: unknown; id?: unknown} {
  try {
    const value = JSON.parse(new TextDecoder().decode(body)) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as {method?: unknown; id?: unknown})
      : {};
  } catch {
    return {};
  }
}

const forbidden = (id: unknown) =>
  Response.json({
    jsonrpc: '2.0',
    id,
    error: {code: FORBIDDEN_RPC, message: 'Forbidden'},
  });

/** The Worker serving `guidance`, the bundled guidance texts. */
export function createWorker(
  guidance: Guidance,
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
        // The body is bounded before its method is read; the handler gets the same bytes.
        const body = await boundedBody(request);
        const {method, id = null} = body ? rpc(body) : {};
        if (typeof method !== 'string' || !permitsMethod(identity, method)) {
          log({component: 'study', stage: 'access', outcome: 'check refused'});
          return forbidden(id);
        }
        request = new Request(request, {body: body!});
      }
      const handler = createMcpHandler(
        () => studyServer(make(env), pkg.version, guidance),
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
