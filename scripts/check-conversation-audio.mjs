// Real browser audio playback. Only the authenticated attachment loader is substituted.
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const bundle = await build({
 configFile: false,
 publicDir: false,
 logLevel: 'error',
 resolve: {alias: {'@': resolve('src')}},
 plugins: [
  react(),
  {
   name: 'audio-preview-fixture',
   enforce: 'pre',
   resolveId(id) {
    if (id.endsWith('/use-attachment-audio')) return '\0audio-preview-fixture';
   },
   load(id) {
    if (id === '\0audio-preview-fixture')
     return `
    import {useEffect,useState} from 'react';
    export function useAttachmentAudio() {
     const [url,setUrl]=useState();
     useEffect(()=>{const timer=setTimeout(()=>setUrl(globalThis.audioQueueTestUrl),30);return()=>clearTimeout(timer)},[]);
     return {url,error:''};
    }`;
   }
  }
 ],
 build: {write: false, minify: false, rollupOptions: {input: resolve('scripts/fixtures/conversation-audio.mjs')}}
});
const files = new Map(bundle.output.map(item => ['/' + item.fileName, item]));
const entry = bundle.output.find(item => item.isEntry).fileName;
let finish;
const outcome = new Promise(resolve => {
 finish = resolve;
});
const server = createServer(async (req, res) => {
 if (req.method === 'POST' && req.url === '/result') {
  let data = '';
  for await (const chunk of req) data += chunk;
  res.end();
  finish(JSON.parse(data));
 } else if (req.url === '/') {
  res.setHeader('Content-Type', 'text/html');
  res.end(
   `<body><script>window.onerror=message=>fetch('/result',{method:'POST',body:JSON.stringify({ok:false,error:String(message)})});</script><script type="module" src="/${entry}"></script></body>`
  );
 } else {
  const file = files.get(req.url);
  if (!file) return res.writeHead(404).end();
  res.setHeader('Content-Type', file.type === 'chunk' ? 'text/javascript' : 'application/octet-stream');
  res.end(file.code ?? file.source);
 }
});
const temp = await realpath(tmpdir());
const profile = await mkdtemp(join(temp, 'sombra-test-audio-'));
let browser, timer;
try {
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 browser = spawn(
  process.env.SOMBRA_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  [
   '--headless',
   '--disable-gpu',
   '--disable-background-networking',
   '--no-first-run',
   '--mute-audio',
   '--autoplay-policy=no-user-gesture-required',
   `--user-data-dir=${profile}`,
   `http://127.0.0.1:${server.address().port}/`
  ],
  {stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true}
 );
 browser.once('error', error => finish({ok: false, error: error.message}));
 browser.once('exit', code => finish({ok: false, error: `Browser exited: ${code}`}));
 timer = setTimeout(() => finish({ok: false, error: 'Browser test timed out'}), 30000);
 const result = await outcome;
 console.log(JSON.stringify(result));
 if (!result.ok) process.exitCode = 1;
} finally {
 clearTimeout(timer);
 if (browser?.pid && browser.exitCode === null) {
  const closed = new Promise(resolve => browser.once('exit', resolve));
  browser.kill();
  await closed;
 }
 server.closeAllConnections();
 server.close();
 if ((await realpath(profile)) === profile && profile.startsWith(join(temp, 'sombra-test-audio-')))
  await rm(profile, {recursive: true, force: true, maxRetries: 3}).catch(() =>
   console.warn('Browser profile retained', profile)
  );
}
