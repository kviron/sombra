/* global document, window */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const retryResize = process.argv.includes('--resize-retry');
const fixture =
 '<!doctype html><meta charset="utf-8"><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script>';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});
try {
 const page = await browser.newPage({viewport: {width: 1080, height: 720}, reducedMotion: 'no-preference'});
 await page.routeWebSocket('**/*', socket => socket.close());
 page.setDefaultTimeout(7500);
 await page.route('**/*', route => {
  const u = new URL(route.request().url());
  if (u.origin !== origin) return route.abort();
  if (u.pathname === '/wgc-layout-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
  return route.continue();
 });
 await page.addInitScript(retry => {
  globalThis.testResizeRetry = retry;
  globalThis.calls = [];
  globalThis.isTauri = true;
  const eventTarget = new EventTarget();
  window.chrome ??= {};
  window.chrome.webview = {
   addEventListener: (...p) => eventTarget.addEventListener(...p),
   removeEventListener: (...p) => eventTarget.removeEventListener(...p),
   releaseBuffer: () => globalThis.calls.push({name: 'buffer-released'})
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
  let callbackId = 0;
  let c = 0;
  window.__TAURI_INTERNALS__ = {
   transformCallback: () => ++callbackId,
   unregisterCallback: () => {},
   metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main', windowLabel: 'main'}},
   async invoke(name, args) {
    globalThis.calls.push({name, args});
    if (name === 'start_web_wallpaper_wgc')
     return globalThis.testResizeRetry && globalThis.breakWgc ? 'mock-wgc-resized' : 'mock-wgc';
    if (name === 'start_web_wallpaper_runtime') return 'mock-png';
    if (name === 'read_web_wallpaper_wgc') {
     if (globalThis.breakWgc && args.token === 'mock-wgc')
      throw Error(globalThis.testResizeRetry ? 'WGC_WINDOW_RESIZED' : 'Generic failure');
     if (args.token === 'mock-wgc-resized') {
      while (!globalThis.allowResizedFrame) await new Promise(resolve => setTimeout(resolve, 20));
     }
     const rgba = new Uint8ClampedArray(32 * 32 * 4);
     for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = ++c % 200;
      rgba[i + 1] = 160;
      rgba[i + 2] = 210;
      rgba[i + 3] = 255;
     }
     queueMicrotask(() =>
      eventTarget.dispatchEvent(
       Object.assign(new Event('sharedbufferreceived'), {
        additionalData: {kind: 'sombra-wallpaper-rgba', token: args.token, sequence: args.seq, width: 32, height: 32},
        getBuffer: () => rgba.buffer
       })
      )
     );
     return;
    }
    if (name === 'read_web_wallpaper_frame') {
     const img = document.createElement('canvas');
     img.width = img.height = 32;
     const m = img.getContext('2d');
     m.fillStyle = '#13579b';
     m.fillRect(0, 0, 32, 32);
     return Uint8Array.from(atob(img.toDataURL('image/png').split(',')[1]), x => x.charCodeAt(0)).buffer;
    }
    if (name === 'plugin:window|is_minimized') return !!globalThis.minimized;
    if (name === 'plugin:event|listen') return ++callbackId;
    if (name.startsWith('plugin:') || /^(ack|pause|stop)_web_wallpaper_/.test(name)) return;
    throw Error('unexpected IPC ' + name);
   }
  };
 }, retryResize);
 await page.goto(origin + '/wgc-layout-fixture');
 await page.evaluate(async () => {
  const React = await import('/node_modules/.vite/deps/react.js');
  const {createElement: h} = React.default ?? React;
  const DOM = await import('/node_modules/.vite/deps/react-dom_client.js');
  const {createRoot} = DOM.default ?? DOM;
  const {WallpaperCrossfade} = await import('/src/app/providers/ThemeProvider/ui/WallpaperCrossfade.tsx');
  await import('/src/app/styles/index.css');
  const mime = 'application/x-sombra-workshop-web+json';
  const content = {
   version: 1,
   html: '<script src="animation.js"></script>',
   styles: [],
   images: [],
   scripts: [{name: 'animation.js', text: 'void 0'}]
  };
  const url = URL.createObjectURL(new Blob(['SOMBRA-WEB/1\n' + JSON.stringify(content)], {type: mime}));
  const root = createRoot(document.querySelector('#fixture'));
  root.render(
   h(
    'main',
    {className: 'relative isolate min-h-dvh'},
    h(WallpaperCrossfade, {
     candidate: {key: 'synthetic', url, mime, assetId: 'a'.repeat(32), source: 'app'},
     keepWhilePending: true,
     fallback: h('p', null, 'Synthetic fallback'),
     filter: '',
     pauseWhenInactive: true,
     pauseWhenHidden: true,
     frameRate: 30,
     onError: () => {
      globalThis.fallbackFailed = true;
     }
    }),
    h('section', {className: 'glass-panel'}, 'Sombra glass pane'),
    h(
     'div',
     {
      'data-wallpaper-click-surface': '',
      style: {position: 'absolute', top: '100px', left: '100px', width: '240px', height: '180px'}
     },
     h(
      'button',
      {
       onClick: () => {
        globalThis.uiClicks = (globalThis.uiClicks ?? 0) + 1;
       }
      },
      'Trusted UI action'
     )
    )
   )
  );
 });
 const presented = '[data-wallpaper-transition="presented"]';
 await page.locator(presented + ' canvas[data-wallpaper-web-runtime]').waitFor();
 await page.waitForFunction(() => globalThis.calls.some(c => c.name === 'ack_web_wallpaper_wgc'));
 assert.equal(
  await page.locator(presented + ' canvas').evaluate(el => el.getContext('2d').getImageData(0, 0, 1, 1).data[3]),
  255
 );
 const clickCount = () => page.evaluate(() => globalThis.calls.filter(c => c.args?.pointer?.click).length);
 await page.getByRole('button', {name: 'Trusted UI action'}).click();
 assert.equal(await page.evaluate(() => globalThis.uiClicks), 1);
 await page.mouse.click(180, 160, {button: 'right'});
 await page.evaluate(() => document.querySelector('[data-wallpaper-click-surface]').click());
 await page.waitForTimeout(100);
 assert.equal(await clickCount(), 0);
 await page.mouse.click(180, 160);
 await page.waitForFunction(() =>
  globalThis.calls.some(c => c.name === 'read_web_wallpaper_wgc' && c.args.pointer?.click)
 );
 assert.equal(await clickCount(), 1);
 await page.evaluate(() => window.dispatchEvent(new Event('blur')));
 await page.waitForFunction(() => globalThis.calls.some(c => c.name === 'pause_web_wallpaper_wgc' && c.args.paused));
 await page.evaluate(() => window.dispatchEvent(new Event('focus')));
 await page.waitForFunction(() => globalThis.calls.some(c => c.name === 'pause_web_wallpaper_wgc' && !c.args.paused));
 await page.evaluate(() => {
  globalThis.minimized = true;
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await page.waitForFunction(
  () => globalThis.calls.filter(c => c.name === 'pause_web_wallpaper_wgc' && c.args.paused).length === 2
 );
 await page.evaluate(() => {
  globalThis.minimized = false;
  globalThis.breakWgc = true;
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await page.locator(presented + ' img[data-wallpaper-web-runtime]').waitFor();
 await page.waitForFunction(
  () => !!document.querySelector('[data-wallpaper-transition="presented"] img')?.naturalWidth
 );
 await page.mouse.click(190, 170);
 await page.waitForFunction(() =>
  globalThis.calls.some(c => c.name === 'read_web_wallpaper_frame' && c.args.pointer?.click)
 );
 assert.equal(await clickCount(), 2);
 if (retryResize) {
  await page.evaluate(() => {
   globalThis.minimized = true;
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() =>
   globalThis.calls.some(c => c.name === 'pause_web_wallpaper_runtime' && c.args.paused)
  );
  await page.waitForTimeout(420);
  assert.equal(await page.evaluate(() => globalThis.calls.filter(c => c.name === 'start_web_wallpaper_wgc').length), 1);
  await page.evaluate(() => {
   globalThis.minimized = false;
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() =>
   globalThis.calls.some(c => c.name === 'read_web_wallpaper_wgc' && c.args.token === 'mock-wgc-resized')
  );
  assert.equal(await page.locator(presented + ' img').isVisible(), true);
  assert.equal(await page.locator(presented + ' canvas').isVisible(), false);
  await page.evaluate(() => {
   globalThis.allowResizedFrame = true;
  });
  await page.locator(presented + ' canvas').waitFor();
  assert.equal(await page.locator(presented + ' img').count(), 0);
  assert.equal(await page.evaluate(() => globalThis.calls.filter(c => c.name === 'start_web_wallpaper_wgc').length), 2);
  console.log('PASS exactly one stable WGC retry; PNG remains visible until first raw frame');
 }
 assert.equal(await page.evaluate(() => !!globalThis.fallbackFailed), false);
 assert.equal(await page.evaluate(() => globalThis.calls.filter(c => c.name === 'stop_web_wallpaper_wgc').length), 1);
 if (!retryResize)
  assert.equal(await page.evaluate(() => globalThis.calls.filter(c => c.name === 'start_web_wallpaper_wgc').length), 1);
 console.log(
  'PASS real Sombra WallpaperCrossfade + WGC canvas stage, pause on focus and separately minimize, then preserved PNG fallback (mock native IPC).'
 );
} finally {
 await browser.close();
}
