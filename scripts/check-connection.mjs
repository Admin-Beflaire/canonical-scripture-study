const app = process.argv[2];
if (!['study', 'control'].includes(app)) throw new Error('Invalid application');
const hostname = process.env[app.toUpperCase() + '_HOSTNAME'];
const url = 'https://' + hostname + '/mcp';
const clientId = process.env.CF_ACCESS_CLIENT_ID;
const clientSecret = process.env.CF_ACCESS_CLIENT_SECRET;
if (!hostname || !clientId || !clientSecret) throw new Error('Missing connection configuration');
const headers = {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream'};
const body = (method, params) => JSON.stringify({jsonrpc:'2.0', id:1, method, params});
const probe = await fetch(url, {method:'POST', headers, body:body('tools/list', {}), redirect:'manual'});
if (![302, 303, 307, 401, 403].includes(probe.status)) throw new Error('Unauthenticated connection was not refused');
Object.assign(headers, {'CF-Access-Client-Id':clientId, 'CF-Access-Client-Secret':clientSecret});
async function rpc(method, params) {
  const res = await fetch(url, {method:'POST', headers, body:body(method, params), redirect:'manual'});
  if (!res.ok) throw new Error('Protected connection check failed: ' + method);
  if (res.headers.get('mcp-session-id')) headers['mcp-session-id'] = res.headers.get('mcp-session-id');
  const payload = await res.text();
  const json = res.headers.get('content-type')?.includes('text/event-stream')
    ? payload.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5))).find(x => x.id === 1)
    : JSON.parse(payload);
  return json;
}
const init = await rpc('initialize', {protocolVersion:'2025-03-26', capabilities:{}, clientInfo:{name:'delivery-check', version:'1'}});
if (!init?.result?.serverInfo) throw new Error('Initialize failed');
headers['MCP-Protocol-Version'] = init.result.protocolVersion;
const notification = await fetch(url, {method:'POST', headers, body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}), redirect:'manual'});
if (!notification.ok) throw new Error('Initialization notification failed');
const list = await rpc('tools/list', {});
if (!list?.result?.tools?.length) throw new Error('Tools not available');
const call = await rpc('tools/call', {name:list.result.tools[0].name, arguments:{}});
if (call?.error?.code !== -32001) throw new Error('Check identity was not denied');
console.log('Protected connection verified');
