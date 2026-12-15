import {DiagnosticError, httpFailure, reportFailure} from './diagnostics.mjs';
let stage = 'validate';
try {
  const app = process.argv[2];
  if (!['study', 'control'].includes(app))
    throw new DiagnosticError('Invalid application');
  const hostname = process.env[app.toUpperCase() + '_HOSTNAME'];
  const url = 'https://' + hostname + '/mcp';
  const clientId = process.env.CF_ACCESS_CLIENT_ID;
  const clientSecret = process.env.CF_ACCESS_CLIENT_SECRET;
  if (!hostname || !clientId || !clientSecret)
    throw new DiagnosticError('Missing connection configuration');
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  const body = (method, params) =>
    JSON.stringify({jsonrpc: '2.0', id: 1, method, params});
  stage = 'unauthenticated refusal';
  const probe = await fetch(url, {
    method: 'POST',
    headers,
    body: body('tools/list', {}),
    redirect: 'manual',
  });
  if (![302, 303, 307, 401, 403].includes(probe.status))
    throw new DiagnosticError('Unauthenticated connection was not refused', {
      httpStatus: probe.status,
    });
  Object.assign(headers, {
    'CF-Access-Client-Id': clientId,
    'CF-Access-Client-Secret': clientSecret,
  });
  async function rpc(method, params) {
    stage = method;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: body(method, params),
      redirect: 'manual',
    });
    if (!res.ok)
      throw httpFailure('Protected connection check: ' + method, res.status);
    if (res.headers.get('mcp-session-id'))
      headers['mcp-session-id'] = res.headers.get('mcp-session-id');
    const payload = await res.text();
    const json = res.headers.get('content-type')?.includes('text/event-stream')
      ? payload
          .split('\n')
          .filter(line => line.startsWith('data:'))
          .map(line => JSON.parse(line.slice(5)))
          .find(x => x.id === 1)
      : JSON.parse(payload);
    return json;
  }
  const init = await rpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: {name: 'delivery-check', version: '1'},
  });
  if (!init?.result?.serverInfo)
    throw new DiagnosticError(
      'Initialize failed',
      Number.isInteger(init?.error?.code) ? {rpcCode: init.error.code} : {},
    );
  headers['MCP-Protocol-Version'] = init.result.protocolVersion;
  stage = 'initialization notification';
  const notification = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
    redirect: 'manual',
  });
  if (!notification.ok)
    throw httpFailure('Initialization notification', notification.status);
  const list = await rpc('tools/list', {});
  if (!list?.result?.tools?.length)
    throw new DiagnosticError(
      'Tools not available',
      Number.isInteger(list?.error?.code) ? {rpcCode: list.error.code} : {},
    );
  const call = await rpc('tools/call', {
    name: list.result.tools[0].name,
    arguments: {},
  });
  if (call?.error?.code !== -32001)
    throw new DiagnosticError(
      'Check identity was not denied',
      Number.isInteger(call?.error?.code) ? {rpcCode: call.error.code} : {},
    );
  console.log('Protected connection verified');
} catch (error) {
  reportFailure('connection check', stage, error);
}
