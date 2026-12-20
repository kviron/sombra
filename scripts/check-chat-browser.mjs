import {spawn} from 'node:child_process';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'vite';

const fixtures = [
 '/scripts/fixtures/chat-klipy-preview.html',
 '/scripts/fixtures/chat-history-scroll.html',
 '/scripts/fixtures/chat-image-progress.html',
 '/scripts/fixtures/sticker-agent-chat.html',
 '/scripts/fixtures/group-background.html',
 '/scripts/fixtures/desktop-accounts.html',
 '/scripts/fixtures/workshop-download.html',
 '/scripts/fixtures/wallpaper-titlebar-stats.html'
];
const browserPath =
 process.env.SOMBRA_TEST_BROWSER ||
 (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const resultPath = '/__sombra_chat_test_result';
let report;

const server = await createServer({
 logLevel: 'error',
 server: {host: '127.0.0.1', port: 0, watch: null},
 plugins: [
  {
   name: 'chat-fixture-report',
   configureServer(dev) {
    dev.middlewares.use(resultPath, (request, response) => {
     const params = new URL(request.url, 'http://localhost').searchParams;
     report?.(params.get('fixture'), params.get('result'));
     response.writeHead(204).end();
    });
   },
   transformIndexHtml(_html, {path}) {
    if (!fixtures.includes(path)) return;
    return [
     {
      tag: 'script',
      injectTo: 'head-prepend',
      children: `
       const send = result => fetch(${JSON.stringify(resultPath)} + '?' +
        new URLSearchParams({fixture: location.pathname, result: String(result)}));
       window.addEventListener('error', event => { if (event.message) void send(event.message); });
       window.addEventListener('unhandledrejection', event => void send(event.reason));
       document.addEventListener('DOMContentLoaded', () => {
        const output = document.getElementById('result');
        const check = () => {
         if (output.textContent !== 'Проверка…') void send(output.textContent);
        };
        new MutationObserver(check).observe(output, {childList: true, subtree: true, characterData: true});
        check();
       }, {once: true});
      `
     }
    ];
   }
  }
 ]
});

const temp = await realpath(tmpdir());
try {
 await server.listen();
 for (const fixture of fixtures) {
  const profile = await mkdtemp(join(temp, 'sombra-chat-test-'));
  const url = new URL(fixture, server.resolvedUrls.local[0]);
  const browser = spawn(browserPath, ['--headless', '--no-first-run', `--user-data-dir=${profile}`, url.href], {
   stdio: 'ignore',
   windowsHide: true
  });
  let timer;
  const exited = new Promise(resolve => {
   browser.once('exit', resolve);
   browser.once('error', resolve);
  });
  try {
   const result = await new Promise(resolve => {
    report = (path, message) => {
     if (path === fixture) resolve(message);
    };
    timer = setTimeout(() => resolve('Timed out waiting for the fixture'), 30_000);
    void exited.then(reason => resolve(`Browser exited: ${reason}`));
   });
   if (result !== 'OK') throw new Error(`${fixture}: ${result}`);
   console.log(`PASS ${fixture}`);
  } finally {
   report = undefined;
   clearTimeout(timer);
   if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
    browser.kill();
    await exited;
   }
   if ((await realpath(profile)) === profile && profile.startsWith(join(temp, 'sombra-chat-test-')))
    await rm(profile, {recursive: true, force: true, maxRetries: 3}).catch(() =>
     console.warn('Test browser profile retained:', profile)
    );
  }
 }
} finally {
 await server.close();
}
