/* global document, window */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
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
 await page.addInitScript(() => {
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
    if (name === 'start_web_wallpaper_wgc') return 'mock-wgc';
    if (name === 'start_web_wallpaper_runtime') return 'mock-png';
    if (name === 'read_web_wallpaper_wgc') {
     if (globalThis.breakWgc) throw Error('Generic capture failure');
     if (globalThis.idleWgc) {
      await new Promise(resolve => setTimeout(resolve, 120));
      return {idle: true};
     }
     await new Promise(resolve => setTimeout(resolve, 5));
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
 });
 await page.goto(origin + '/wgc-layout-fixture');
 await page.evaluate(async () => {
  const React = await import('/node_modules/.vite/deps/react.js');
  const {createElement: h} = React.default ?? React;
  const DOM = await import('/node_modules/.vite/deps/react-dom_client.js');
  const {createRoot} = DOM.default ?? DOM;
  const {WallpaperCrossfade} = await import('/src/app/providers/ThemeProvider/ui/WallpaperCrossfade.tsx');
  const {WallpaperPlaybackSettings} = await import('/src/app/providers/ThemeProvider/ui/WallpaperPlaybackSettings.tsx');
  const {defaultWallpaperPlayback, setWallpaperPlayback, useWallpaperPlayback} =
   await import('/src/app/providers/ThemeProvider/lib/wallpaper-playback.ts');
  const {TooltipProvider} = await import('/src/shared/ui/tooltip.tsx');
  await import('/src/app/styles/index.css');
  setWallpaperPlayback({...defaultWallpaperPlayback, frameRate: 30});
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
  function Layout() {
   const {frameRate} = useWallpaperPlayback();
   return h(
    'main',
    {className: 'relative isolate min-h-dvh'},
    h(WallpaperCrossfade, {
     candidate: {key: 'synthetic', url, mime, assetId: 'a'.repeat(32), source: 'app'},
     keepWhilePending: true,
     fallback: h('p', null, 'Synthetic fallback'),
     filter: '',
     pauseWhenInactive: true,
     pauseWhenHidden: true,
     frameRate,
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
    ),
    h(
     'aside',
     {style: {position: 'fixed', right: 0, bottom: 0, width: '340px'}},
     h(TooltipProvider, null, h(WallpaperPlaybackSettings))
    )
   );
  }
  root.render(h(Layout));
 });
 const presented = '[data-wallpaper-transition="presented"]';
 await page.locator(presented + ' canvas[data-wallpaper-web-runtime]').waitFor();
 await page.waitForFunction(() => globalThis.calls.some(c => c.name === 'ack_web_wallpaper_wgc'));
 assert.equal(
  await page.locator(presented + ' canvas').evaluate(el => el.getContext('2d').getImageData(0, 0, 1, 1).data[3]),
  255
 );
 const count = name => page.evaluate(name => globalThis.calls.filter(c => c.name === name).length, name);
 const measurements = {};
 for (const [mode, label] of [
  [15, '15 кадров/с'],
  [30, '30 кадров/с'],
  [60, '60 кадров/с'],
  [0, 'Авто, как в файле']
 ]) {
  const button = page.getByRole('button', {name: label});
  await button.click();
  await page.waitForFunction(
   mode => globalThis.calls.some(c => c.name === 'read_web_wallpaper_wgc' && c.args.frameRate === mode),
   mode
  );
  await page.waitForTimeout(100);
  const before = await count('ack_web_wallpaper_wgc');
  const start = Date.now();
  await page.waitForTimeout(750);
  measurements[mode] = (((await count('ack_web_wallpaper_wgc')) - before) * 1000) / (Date.now() - start);
  assert.equal(await count('start_web_wallpaper_wgc'), 1);
  assert.equal(await count('stop_web_wallpaper_wgc'), 0);
 }
 assert.ok(Math.abs(measurements[15] - 15) <= 4, JSON.stringify(measurements));
 assert.ok(Math.abs(measurements[30] - 30) <= 5, JSON.stringify(measurements));
 assert.ok(Math.abs(measurements[60] - 60) <= 8, JSON.stringify(measurements));
 assert.ok(measurements[0] > 70, JSON.stringify(measurements));
 await page.evaluate(() => {
  globalThis.idleWgc = true;
 });
 await page.waitForTimeout(200);
 const beforeIdle = await count('ack_web_wallpaper_wgc');
 await page.waitForTimeout(350);
 assert.equal(await count('ack_web_wallpaper_wgc'), beforeIdle);
 assert.equal(await count('start_web_wallpaper_runtime'), 0);
 await page.evaluate(() => {
  globalThis.idleWgc = false;
 });
 await page.waitForFunction(
  before => globalThis.calls.filter(c => c.name === 'ack_web_wallpaper_wgc').length > before,
  beforeIdle
 );
 await page.getByRole('button', {name: '30 кадров/с'}).click();
 console.log('Mock-native Chromium rates (real Appearance setting, one WGC token, no ACK while idle):', measurements);
 // Match the narrow, maximized, restored and rapidly changing host sizes while
 // the mocked native helper keeps sending the same 32×32 source extent.
 async function keepDrawingAcrossResize(element, frameCommand) {
  const selector = presented + ' ' + element;
  const output = page.locator(selector);
  await output.evaluate(el => {
   globalThis.resizeOutput = el;
  });
  const extents = [
   [760, 540],
   [1600, 900],
   [1000, 700],
   [1020, 720],
   [990, 690],
   [1320, 680]
  ];
  for (const [width, height] of extents) {
   await page.setViewportSize({width, height});
   assert.deepEqual(
    await output.evaluate(el => ({
     same: el === globalThis.resizeOutput,
     view: [el.clientWidth, el.clientHeight],
     fit: window.getComputedStyle(el).objectFit
    })),
    {same: true, view: [width, height], fit: 'cover'}
   );
  }
  // PNG intrinsic dimensions can be transiently unavailable during its normal
  // asynchronous decode; wait for a decoded frame without waiting on each resize.
  await page.waitForFunction(selector => {
   const el = document.querySelector(selector);
   if (el !== globalThis.resizeOutput) return false;
   return el instanceof window.HTMLCanvasElement
    ? el.width === 32 && el.height === 32
    : el.naturalWidth === 32 && el.naturalHeight === 32;
  }, selector);
  const before = await count(frameCommand);
  await page.waitForFunction(
   ({frameCommand, before}) => globalThis.calls.filter(c => c.name === frameCommand).length > before,
   {frameCommand, before}
  );
 }
 await keepDrawingAcrossResize('canvas[data-wallpaper-web-runtime]', 'ack_web_wallpaper_wgc');
 assert.equal(await count('start_web_wallpaper_wgc'), 1);
 assert.equal(await count('stop_web_wallpaper_wgc'), 0);
 assert.equal(await count('start_web_wallpaper_runtime'), 0);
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
 // A 32×32 square covers the 1320×680 viewport; y includes a 320 px centered crop.
 assert.deepEqual(await page.evaluate(() => globalThis.calls.find(c => c.args?.pointer?.click).args.pointer), {
  x: 140,
  y: 372,
  click: true
 });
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
 await keepDrawingAcrossResize('img[data-wallpaper-web-runtime]', 'read_web_wallpaper_frame');
 assert.equal(await count('start_web_wallpaper_runtime'), 1);
 assert.equal(await count('stop_web_wallpaper_runtime'), 0);
 await page.mouse.click(190, 170);
 await page.waitForFunction(() =>
  globalThis.calls.some(c => c.name === 'read_web_wallpaper_frame' && c.args.pointer?.click)
 );
 assert.equal(await clickCount(), 2);
 assert.equal(await page.evaluate(() => !!globalThis.fallbackFailed), false);
 assert.equal(await page.evaluate(() => globalThis.calls.filter(c => c.name === 'stop_web_wallpaper_wgc').length), 1);
 assert.equal(await count('start_web_wallpaper_wgc'), 1);
 console.log(
  'PASS Sombra WGC and PNG stay mounted and keep drawing across viewport resizes; cropped input, pause/minimize, and real error fallback (mock native IPC).'
 );
} finally {
 await browser.close();
}
