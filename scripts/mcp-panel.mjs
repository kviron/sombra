import {randomUUID, timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';

function readConnection() {
 const config = JSON.parse(process.env.SOMBRA_MCP_CONNECTION || '{}');
 const url = new URL(config.url);
 if (
  url.protocol !== 'http:' ||
  url.hostname !== '127.0.0.1' ||
  !url.port ||
  url.pathname !== '/mcp' ||
  url.username ||
  url.password ||
  url.search ||
  url.hash ||
  !/^[a-f0-9]{32}$/.test(config.token)
 )
  throw new Error('Invalid loopback MCP configuration');
 return {url, token: config.token};
}

const connection = (() => {
 try {
  return readConnection();
 } catch {
  console.error('Скопируйте подключение в Sombra и передайте JSON в SOMBRA_MCP_CONNECTION.');
  process.exit(1);
 }
})();

const [html, js] = await Promise.all([
 readFile(new URL('./mcp-panel/panel.html', import.meta.url)),
 readFile(new URL('./mcp-panel/panel.mjs', import.meta.url))
]);
const baseHeaders = {
 authorization: `Bearer ${connection.token}`,
 'content-type': 'application/json',
 accept: 'application/json, text/event-stream'
};
let id = 0;
let initialized;
const panelKey = randomUUID().replaceAll('-', '');
const panelKeyBytes = Buffer.from(panelKey);

async function rpc(method, params, version, notification = false) {
 const headers = {...baseHeaders, ...(version && {'mcp-protocol-version': version})};
 const response = await fetch(connection.url, {
  method: 'POST',
  headers,
  body: JSON.stringify({jsonrpc: '2.0', ...(!notification && {id: ++id}), method, params}),
  redirect: 'error',
  signal: AbortSignal.timeout(45_000)
 });
 if (!response.ok) throw new Error(`MCP HTTP ${response.status}`);
 if (notification) return;
 const body = await response.json();
 if (body.error) throw new Error(`MCP JSON-RPC ${body.error.code}`);
 return body.result;
}

function connect() {
 initialized ??= (async () => {
  const result = await rpc('initialize', {
   protocolVersion: '2025-11-25',
   capabilities: {},
   clientInfo: {name: 'sombra-ag-ui-panel', version: '1.0.0'}
  });
  await rpc('notifications/initialized', {}, result.protocolVersion, true);
  return result.protocolVersion;
 })().catch(error => {
  initialized = undefined;
  throw error;
 });
 return initialized;
}

async function json(request) {
 let body = '';
 for await (const chunk of request) {
  body += chunk;
  if (body.length > 16 * 1024) throw new Error('large request');
 }
 return JSON.parse(body);
}

function responseJson(response, status, data) {
 response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
 response.end(JSON.stringify(data));
}

async function runAgent(request, response) {
 let input;
 try {
  input = await json(request);
 } catch {
  responseJson(response, 400, {error: 'invalid_run'});
  return;
 }
 const {name, arguments: args} = input?.forwardedProps ?? {};
 if (
  typeof input?.threadId !== 'string' ||
  typeof input?.runId !== 'string' ||
  !Array.isArray(input.messages) ||
  typeof name !== 'string' ||
  !/^[a-z_]{1,50}$/.test(name) ||
  !args ||
  typeof args !== 'object' ||
  Array.isArray(args)
 ) {
  responseJson(response, 400, {error: 'invalid_run'});
  return;
 }
 const {threadId, runId} = input;
 const toolCallId = randomUUID();
 const lastMessage = input.messages.at(-1);
 const parentMessageId = typeof lastMessage?.id === 'string' ? lastMessage.id : undefined;
 response.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache'});
 const send = (type, event) => response.write(`data: ${JSON.stringify({type, ...event})}\n\n`);
 send('RUN_STARTED', {threadId, runId});
 send('TOOL_CALL_START', {toolCallId, toolCallName: name, parentMessageId});
 send('TOOL_CALL_ARGS', {toolCallId, delta: JSON.stringify(args)});
 send('TOOL_CALL_END', {toolCallId});
 try {
  const result = await rpc('tools/call', {name, arguments: args}, await connect());
  const content = result.structuredContent ?? result.content;
  send('TOOL_CALL_RESULT', {messageId: randomUUID(), toolCallId, role: 'tool', content: JSON.stringify(content)});
  send('RUN_FINISHED', {threadId, runId});
 } catch {
  send('RUN_ERROR', {message: 'Проверьте, что MCP включён в Sombra и панель запущена с актуальным подключением.'});
 } finally {
  response.end();
 }
}

const server = createServer(async (request, response) => {
 const host = `127.0.0.1:${server.address().port}`;
 const origin = `http://${host}`;
 response.setHeader('Cache-Control', 'no-store');
 response.setHeader('X-Content-Type-Options', 'nosniff');
 response.setHeader(
  'Content-Security-Policy',
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
 );
 if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== origin)) {
  responseJson(response, 403, {error: 'invalid_origin'});
  return;
 }
 if (request.method === 'GET' && request.url === '/') {
  response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(html);
 } else if (request.method === 'GET' && request.url === '/panel.mjs') {
  response.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8'}).end(js);
 } else if (!authorizedPanel(request)) {
  responseJson(response, 401, {error: 'invalid_panel_key'});
 } else if (request.method === 'GET' && request.url === '/tools') {
  try {
   responseJson(response, 200, await rpc('tools/list', {}, await connect()));
  } catch {
   responseJson(response, 502, {error: 'mcp_unavailable'});
  }
 } else if (request.method === 'POST' && request.url === '/agent' && request.headers.origin === origin) {
  await runAgent(request, response);
 } else {
  responseJson(response, 404, {error: 'not_found'});
 }
});

function authorizedPanel(request) {
 const key = Buffer.from(request.headers['x-sombra-panel'] ?? '');
 return key.length === panelKeyBytes.length && timingSafeEqual(key, panelKeyBytes);
}

server.listen(0, '127.0.0.1', () =>
 console.log(`Панель Sombra MCP: http://127.0.0.1:${server.address().port}/#${panelKey}`)
);
