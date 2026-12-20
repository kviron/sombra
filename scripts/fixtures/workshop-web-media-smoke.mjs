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
 page.setDefaultTimeout(15000);
 await page.route('**/*', route => {
  const u = new URL(route.request().url());
  if (u.origin !== origin) return route.abort();
  if (u.pathname === '/wgc-layout-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
  return route.continue();
 });
 await page.addInitScript(() => {
  Object.defineProperty(navigator, 'userAgent', {get: () => (globalThis.notWindows ? 'Linux' : 'Windows NT 10.0')});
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
  let starts = 0;
  window.__TAURI_INTERNALS__ = {
   transformCallback: () => ++callbackId,
   unregisterCallback: () => {},
   metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main', windowLabel: 'main'}},
   async invoke(name, args) {
    globalThis.calls.push({name, args});
    if (name === 'start_web_wallpaper_wgc') return 'wgc-' + ++starts;
    if (name === 'start_web_wallpaper_runtime') return 'mock-png';
    if (name === 'read_web_wallpaper_wgc') {
     if (args.token === 'wgc-2') {
      while (globalThis.holdSecond) await new Promise(resolve => setTimeout(resolve, 12));
     }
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
    if (name === 'set_workshop_web_media' || name === 'set_web_wallpaper_audio') return;
    if (name === 'plugin:window|is_minimized') return !!globalThis.minimized;
    if (name === 'plugin:event|listen') return ++callbackId;
    if (name.startsWith('plugin:') || /^(ack|pause|stop)_web_wallpaper_/.test(name)) return;
    throw Error('unexpected IPC ' + name);
   }
  };
 });
 const mount = async () => {
  await page.goto(origin + '/wgc-layout-fixture', {waitUntil: 'domcontentloaded', timeout: 35000});
  await page.evaluate(async () => {
   const React = await import('/node_modules/.vite/deps/react.js');
   const {createElement: h, useState} = React.default ?? React;
   const DOM = await import('/node_modules/.vite/deps/react-dom_client.js');
   const {createRoot} = DOM.default ?? DOM;
   const {WallpaperCrossfade} = await import('/src/app/providers/ThemeProvider/ui/WallpaperCrossfade.tsx');
   const {WallpaperPlaybackSettings} =
    await import('/src/app/providers/ThemeProvider/ui/WallpaperPlaybackSettings.tsx');
   const {useWallpaperPlayback} = await import('/src/app/providers/ThemeProvider/lib/wallpaper-playback.ts');
   const {TooltipProvider} = await import('/src/shared/ui/tooltip.tsx');
   await import('/src/app/styles/index.css');
   const mime = 'application/x-sombra-workshop-web+json';
   const html = '<script src="animation.js"></script>';
   const scripts = [{name: 'animation.js', text: 'void 0'}];
   const project = n => ({
    key: String(n),
    url: URL.createObjectURL(
     new Blob(['SOMBRA-WEB/1\n' + JSON.stringify({version: 1, html, scripts, styles: [], images: []})], {type: mime})
    ),
    mime,
    assetId: String(n).repeat(32),
    source: 'app'
   });
   const left = project(1);
   const right = project(2);
   function Layout() {
    const [preview, setPreview] = useState(false);
    const [item, select] = useState(left);
    globalThis.preview = setPreview;
    globalThis.selectNext = () => select(right);
    const {mediaMetadata} = useWallpaperPlayback();
    return h(
     'main',
     {className: 'relative isolate min-h-dvh'},
     h(WallpaperCrossfade, {
      candidate: item,
      mediaMetadata: mediaMetadata && !preview,
      pauseWhenInactive: false,
      pauseWhenHidden: true,
      fallback: null,
      filter: '',
      onError: error => {
       globalThis.failure = String(error);
      }
     }),
     h(TooltipProvider, null, h(WallpaperPlaybackSettings))
    );
   }
   createRoot(document.querySelector('#fixture')).render(h(Layout));
  });
 };
 const command = 'set_workshop_web_media';
 const calls = () =>
  page.evaluate(command => globalThis.calls.filter(c => c.name === command).map(c => c.args), command);
 const waitLease = (token, enabled) =>
  page.waitForFunction(
   ({command, token, enabled}) =>
    globalThis.calls.some(c => c.name === command && c.args.token === token && c.args.enabled === enabled),
   {command, token, enabled}
  );
 // An existing profile without a saved opt-in must remain disabled.
 await page.addInitScript(() => window.localStorage.setItem('sombra.wallpaper.playback.v1', '{}'));
 await mount();
 const control = page.getByRole('switch', {name: 'Данные о музыке в веб-обоях'});
 const shown = '[data-wallpaper-transition="presented"]';
 await page.locator(shown + ' canvas').waitFor();
 assert.equal(await control.getAttribute('aria-checked'), 'false');
 assert.deepEqual(await calls(), []);
 await control.click();
 await waitLease('wgc-1', true);
 const store = () => page.evaluate(() => JSON.parse(window.localStorage.getItem('sombra.wallpaper.playback.v1')));
 assert.equal((await store()).mediaMetadata, true);
 await page.evaluate(() => {
  globalThis.preview(true);
 });
 await waitLease('wgc-1', false);
 const previewAt = (await calls()).length;
 await page.waitForTimeout(650);
 assert.equal((await calls()).length, previewAt, 'Preview cannot renew the active media lease');
 await page.evaluate(() => {
  globalThis.preview(false);
  globalThis.holdSecond = true;
  globalThis.selectNext();
 });
 await page.waitForFunction(() =>
  globalThis.calls.some(c => c.name === 'read_web_wallpaper_wgc' && c.args.token === 'wgc-2')
 );
 assert.ok(!(await calls()).some(c => c.token === 'wgc-2'));
 await page.evaluate(() => {
  globalThis.holdSecond = false;
 });
 await waitLease('wgc-2', true);
 const transitions = await calls();
 assert.ok(
  transitions.some(
   (c, i) => c.token === 'wgc-1' && !c.enabled && i < transitions.findIndex(x => x.token === 'wgc-2' && x.enabled)
  )
 );
 const phase2 = transitions.findIndex(c => c.token === 'wgc-2' && c.enabled);
 assert.ok(transitions.slice(phase2).every(c => c.token !== 'wgc-1' || !c.enabled));
 await page.evaluate(() => {
  globalThis.minimized = true;
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await waitLease('wgc-2', false);
 const pauseAt = (await calls()).length;
 await page.waitForTimeout(650);
 assert.equal((await calls()).length, pauseAt, 'Paused owners cannot renew');
 await page.evaluate(() => {
  globalThis.minimized = false;
  globalThis.breakWgc = true;
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await page.locator(shown + ' img').waitFor();
 await waitLease('mock-png', true);
 const png = (await calls()).find(c => c.token === 'mock-png' && c.enabled);
 assert.equal(png.raw, false);
 await control.click();
 await waitLease('mock-png', false);
 assert.equal((await store()).mediaMetadata, false);
 for (const c of await calls()) assert.deepEqual(Object.keys(c).sort(), ['enabled', 'raw', 'revision', 'token']);
 assert.equal(await page.evaluate(() => !!globalThis.failure), false);
 // A saved opt-in must not invoke anything or show a switch on a non-Windows host.
 await page.addInitScript(() => {
  globalThis.notWindows = true;
  window.localStorage.setItem('sombra.wallpaper.playback.v1', '{"mediaMetadata":true}');
 });
 await mount();
 await page.locator(shown + ' canvas').waitFor();
 assert.equal(await control.count(), 0);
 assert.deepEqual(await calls(), []);
 console.log(
  'PASS production settings + crossfade (mock native): legacy stays off, only displayed leases, preview/paused revocation, WGC-to-PNG handoff, no strings, non-Windows off'
 );
} finally {
 await browser.close();
}
