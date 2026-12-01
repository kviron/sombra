import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile, writeFile, mkdtemp, realpath} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {tmpdir} from 'node:os';
const source = await readFile(resolve(process.argv[2] || 'scripts/fixtures/conversation-details.js'), 'utf8');
const bundle = await build({
 configFile: false,
 publicDir: false,
 logLevel: 'error',
 resolve: {alias: {'@': resolve('src')}},
 plugins: [
  react(),
  tailwind(),
  {
   name: 'fixture',
   enforce: 'pre',
   resolveId(id) {
    const apiRoot = resolve('src/shared/api').replaceAll('\\', '/');
    const normalized = id.replaceAll('\\', '/');
    if (id === '@/shared/api' || normalized === apiRoot || normalized === apiRoot + '/index.ts') return '\0api';
    if (id === 'picker-fixture') return '\0picker-fixture';
   },
   load(id) {
    if (id === '\0api')
     return `const fallback={conversation:{searchMembers:()=>new Promise(()=>{}),update:async p=>({...p,id:p.dialog,owner:'me',revision:1}),invite:async p=>({...p,id:p.dialog,owner:'me',revision:1})}};
export const api=new Proxy(fallback,{get:(target,key)=>globalThis.__fixtureApi?.[key]??target[key]});
export * from '@/shared/api/index.ts?fixture-base';
export const attachmentCacheService=new Proxy({},{get:(_,key)=>globalThis.__fixtureCache?.[key]});`;
    if (id === '\0picker-fixture') return source;
   }
  }
 ],
 build: {write: false, minify: false, rollupOptions: {input: 'picker-fixture'}}
});
const files = new Map(bundle.output.map(x => ['/' + x.fileName, x]));
const entry = bundle.output.find(x => x.isEntry).fileName;
const css = bundle.output
 .filter(x => x.fileName.endsWith('.css'))
 .map(x => '<link rel="stylesheet" href="/' + x.fileName + '">')
 .join('');
let report;
const server = createServer(async (req, res) => {
 if (req.url === '/result') {
  let body = '';
  for await (const c of req) body += c;
  report = JSON.parse(body);
  res.end();
  return;
 }

 if (req.url === '/') {
  res.setHeader('content-type', 'text/html');
  res.end(
   '<html class="dark"><head>' +
    css +
    '</head><body style="margin:0;background:#17121e;color:#eee"><script type="module" src="/' +
    entry +
    '"></script></body></html>'
  );
  return;
 }
 const file = files.get(req.url);
 if (!file) {
  res.writeHead(404).end();
  return;
 }
 res.setHeader(
  'content-type',
  file.type === 'chunk' ? 'text/javascript' : file.fileName.endsWith('.css') ? 'text/css' : 'application/octet-stream'
 );
 res.end(file.code ?? file.source);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const profile = await mkdtemp(join(await realpath(tmpdir()), 'sombra-picker-'));
const screenshot = resolve(process.argv[3] || 'release/conversation-details-check.png');
const browser = spawn(
 'C:/Program Files/Google/Chrome/Application/chrome.exe',
 [
  '--headless',
  '--disable-gpu',
  '--no-first-run',
  '--disable-background-networking',
  ...(process.env.SOMBRA_TEST_AUTOPLAY === '1' ? ['--autoplay-policy=no-user-gesture-required'] : []),
  '--hide-scrollbars',
  '--window-size=1280,900',
  '--remote-debugging-port=0',
  '--user-data-dir=' + profile,
  'http://127.0.0.1:' + server.address().port
 ],
 {stdio: 'ignore', windowsHide: true}
);

for (let i = 0; i < 200 && !report; i++) await new Promise(r => setTimeout(r, 50));
await new Promise(r => setTimeout(r, 300));
const debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
const tabs = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
const tab = tabs.find(x => x.type === 'page');
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, {once: true}));
const captured = new Promise((resolve, reject) =>
 ws.addEventListener('message', e => {
  const v = JSON.parse(e.data);
  if (v.id === 1) {
   if (v.error) reject(v.error);
   else resolve(v.result.data);
  }
 })
);
ws.send(JSON.stringify({id: 1, method: 'Page.captureScreenshot', params: {format: 'png'}}));
await writeFile(screenshot, Buffer.from(await captured, 'base64'));
ws.close();
browser.kill();

console.log(JSON.stringify({report, screenshot}));
server.closeAllConnections();
server.close();
if (!report?.ok) process.exitCode = 1;
