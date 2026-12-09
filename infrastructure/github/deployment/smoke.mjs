import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];

/** Only fixed local failure codes and HTTP status, never remote response text. */
class SmokeFailure extends Error {
  /** @param {string} message @param {string} reason @param {Record<string, unknown>} body @param {string | undefined} version @param {number} [status] @param {number} [rpcCode] */
  constructor(message, reason, body, version, status, rpcCode) {
    super(message);
    this.reason = reason;
    this.operation = String(body.method).replace('/', '_');
    this.version = version;
    this.status = status;
    this.rpcCode = rpcCode;
  }
}

/** @param {string} hostname @param {string | undefined} clientId @param {string | undefined} clientSecret */
function validateInputs(hostname, clientId, clientSecret) {
  if (
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(hostname) ||
    !/^[a-f0-9]{32}\.access$/.test(clientId ?? '') ||
    !clientSecret ||
    /[\r\n;]/.test(clientSecret)
  )
    throw new Error('Invalid smoke inputs');
}

/** @param {Response} response @param {Record<string, unknown>} body @param {string | undefined} expectedVersion */
async function readRpcResult(response, body, expectedVersion) {
  let json;
  try {
    const text = await response.text();
    json = response.headers.get('Content-Type')?.includes('text/event-stream')
      ? JSON.parse(
          text
            .split('\n')
            .find(line => line.startsWith('data: '))
            ?.slice(6) ?? 'null',
        )
      : JSON.parse(text);
  } catch {
    throw new SmokeFailure(
      'Protocol response was not readable JSON',
      'protocol_decode',
      body,
      expectedVersion,
      response.status,
    );
  }
  if (json?.id === body.id && Number.isSafeInteger(json?.error?.code)) {
    throw new SmokeFailure(
      'Protocol RPC refused',
      'rpc_refused',
      body,
      expectedVersion,
      response.status,
      json.error.code,
    );
  }
  if (!json || json.id !== body.id || json.error || !json.result)
    throw new SmokeFailure(
      'Protocol response failed',
      'protocol_response',
      body,
      expectedVersion,
      response.status,
    );
  return json.result;
}

/** @param {string} url @param {string | undefined} clientId @param {string | undefined} clientSecret @param {(url: string, options: RequestInit) => Promise<Response>} fetcher */
function makePost(url, clientId, clientSecret, fetcher) {
  /** @param {Record<string, unknown>} body @param {boolean} authenticated @param {string | undefined} [version] @param {string | undefined} [expectedVersion] */
  return async (body, authenticated, version, expectedVersion = version) => {
    try {
      return await fetcher(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(version ? {'MCP-Protocol-Version': version} : {}),
          ...(authenticated
            ? {
                'CF-Access-Client-Id': clientId,
                'CF-Access-Client-Secret': clientSecret,
              }
            : {}),
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new SmokeFailure(
        'Protected request failed',
        authenticated ? 'authenticated_request' : 'unauthenticated_request',
        body,
        expectedVersion,
      );
    }
  };
}

/** @param {ReturnType<typeof makePost>} post @param {Record<string, unknown>} body @param {string | undefined} [version] @param {string | undefined} [expectedVersion] */
async function rpc(post, body, version, expectedVersion = version) {
  const response = await post(body, true, version, expectedVersion);
  if (response.status !== 200)
    throw new SmokeFailure(
      'Authenticated endpoint failed',
      'authenticated_status',
      body,
      expectedVersion,
      response.status,
    );
  return readRpcResult(response, body, expectedVersion);
}

/** @param {string} hostname @param {string | undefined} clientId @param {string | undefined} clientSecret @param {(url: string, options: RequestInit) => Promise<Response>} fetcher */
export async function smoke(hostname, clientId, clientSecret, fetcher = fetch) {
  validateInputs(hostname, clientId, clientSecret);
  const url = `https://${hostname}/mcp`;
  const post = makePost(url, clientId, clientSecret, fetcher);
  const ping = {jsonrpc: '2.0', id: 1, method: 'ping'};
  const denied = await post(ping, false);
  if (![302, 303, 401, 403].includes(denied.status))
    throw new SmokeFailure(
      'Unauthenticated endpoint did not deny access',
      'unauthenticated_status',
      ping,
      undefined,
      denied.status,
    );
  await denied.body?.cancel();
  for (const version of versions) {
    const initialized = await rpc(
      post,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: {
          protocolVersion: version,
          capabilities: {},
          clientInfo: {name: 'deployment-check', version: '1'},
        },
      },
      undefined,
      version,
    );
    if (initialized.protocolVersion !== version)
      throw new SmokeFailure(
        'Baseline negotiation failed',
        'negotiation',
        {method: 'initialize'},
        version,
        200,
      );
    await rpc(post, ping, version);
    if (initialized.capabilities?.tools) {
      const listed = await rpc(
        post,
        {jsonrpc: '2.0', id: 3, method: 'tools/list', params: {}},
        version,
      );
      if (!Array.isArray(listed.tools))
        throw new SmokeFailure(
          'Tool discovery failed',
          'discovery',
          {method: 'tools/list'},
          version,
          200,
        );
    }
  }
  // A successful auth handshake must not authorize domain-tool execution.
  const forbidden = await post(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {name: 'fixture', arguments: {}},
    },
    true,
    versions[0],
  );
  if (![401, 403].includes(forbidden.status))
    throw new SmokeFailure(
      'Deployment identity can call tools',
      'forbidden_tool_status',
      {method: 'tools/call'},
      versions[0],
      forbidden.status,
    );
  await forbidden.body?.cancel();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    await smoke(
      process.argv[2] ?? '',
      process.env.DEPLOYMENT_ACCESS_CLIENT_ID,
      process.env.DEPLOYMENT_ACCESS_CLIENT_SECRET,
    );
    console.log(
      'Protected HTTP protocol checks passed; actual host observations remain separate',
    );
  } catch (error) {
    if (error instanceof SmokeFailure) {
      console.error(
        `CSS_SMOKE_FAILURE ${error.reason} ${error.operation} ${error.version ?? 'none'} ${error.status ?? 'none'} ${error.rpcCode ?? 'none'}`,
      );
    } else {
      console.error('Protected endpoint check failed');
    }
    process.exitCode = 1;
  }
}
