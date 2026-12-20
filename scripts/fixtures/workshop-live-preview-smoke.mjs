/* global document, window */
/* PLAYWRIGHT_PATH=/path/to/playwright CHROME_PATH=/path/to/chromium SOMBRA_URL=http://127.0.0.1:1485 node scripts/fixtures/workshop-live-preview-smoke.mjs */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1485';
const fixture =
 '<!doctype html><html lang="ru"><body><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></body></html>';
const videoBytes = [...(await readFile(new URL('./wallpaper-test-fixture.webm', import.meta.url)))];
const pngBytes = [
 ...Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
  'base64'
 )
];
const browser = await chromium.launch({
 executablePath: process.env.CHROME_PATH,
 args: ['--no-sandbox'],
 headless: true
});
try {
 const page = await browser.newPage({viewport: {width: 360, height: 410}, reducedMotion: 'no-preference'});
 await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.href === 'https://example.test/preview.jpg')
   return route.fulfill({body: Buffer.from(pngBytes), contentType: 'image/png'});
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/live-catalog-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
  return route.continue();
 });
 await page.addInitScript(
  ({videoBytes, pngBytes}) => {
   const list = Array.from({length: 24}, (_, index) => {
    const n = index + 1;
    return {
     id: `${n}`,
     title: `Элемент ${String(n).padStart(2, '0')}`,
     kind: n === 22 ? 'scene' : 'video',
     tags: [],
     importKind: n === 22 ? 'preview' : 'video',
     previewMime: n === 24 ? null : 'image/png'
    };
   });
   const stats = {video: [], poster: [], mutations: [], revokedVideo: []};
   const activeVideos = new Set();
   const create = URL.createObjectURL.bind(URL);
   URL.createObjectURL = blob => {
    const url = create(blob);
    if (blob.type.startsWith('video/')) activeVideos.add(url);
    return url;
   };
   const revoke = URL.revokeObjectURL.bind(URL);
   URL.revokeObjectURL = url => {
    if (activeVideos.delete(url)) stats.revokedVideo.push(url);
    return revoke(url);
   };
   globalThis.previewStats = stats;
   globalThis.isTauri = true;
   window.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
     if (command === 'read_wallpaper_catalog') return {folder: 'synthetic', items: list, limited: false};
     if (command === 'preview_wallpaper_catalog') {
      if (args.live) {
       stats.video.push(args.id);
       if (args.id === '21') throw new Error('Unsupported codec');
       if (args.id === '20') await new Promise(resolve => setTimeout(resolve, 750));
       return new Uint8Array(videoBytes).buffer;
      }
      stats.poster.push(args.id);
      return new Uint8Array(pngBytes).buffer;
     }
     if (command === 'remote_api' && args.request.op === 'steam_workshop_search')
      return {
       configured: true,
       items: [
        {
         id: '9007199254740993',
         title: 'Только онлайн',
         kind: 'video',
         tags: [],
         previewUrl: 'https://example.test/preview.jpg'
        }
       ]
      };
     stats.mutations.push(command);
     throw new Error('Unexpected mocked command: ' + command);
    }
   };
  },
  {videoBytes, pngBytes}
 );
 await page.goto(origin + '/live-catalog-fixture');
 await page.evaluate(async () => {
  await import('/src/app/styles/index.css');
  const loaded = await import('/node_modules/.vite/deps/react.js');
  const react = loaded.default ?? loaded;
  const dom = await import('/node_modules/.vite/deps/react-dom_client.js');
  const {createRoot} = dom.default ?? dom;
  const {WorkshopCatalog} = await import('/src/entities/wallpaper/ui/workshop-catalog.tsx');
  createRoot(document.querySelector('#fixture')).render(
   react.createElement(WorkshopCatalog, {
    scope: 'app',
    embedded: true,
    initiallyOpen: true
   })
  );
 });
 const region = page.getByRole('region', {name: 'Каталог обоев Wallpaper Engine'});
 const items = region.getByRole('listitem');
 const allVideo = page.locator('video');
 const players = page.locator('[data-workshop-video-preview]');
 const preview = title => region.getByRole('button', {name: 'Посмотреть обои: ' + title, exact: true});
 const next = region.getByRole('button', {name: 'Дальше', exact: true});
 const stats = () => page.evaluate(() => JSON.parse(JSON.stringify(globalThis.previewStats)));
 await preview('Элемент 01').waitFor();
 assert.equal(await items.count(), 8);
 await page.waitForFunction(() => globalThis.previewStats.poster.length > 0);
 assert(await items.nth(7).evaluate(row => row.getBoundingClientRect().top >= window.innerHeight));
 assert.equal((await stats()).poster.includes('8'), false, 'offscreen poster should not request IPC');
 assert.equal(await allVideo.count(), 0);
 assert.deepEqual((await stats()).video, []);
 await next.click();
 await preview('Элемент 09').waitFor();
 assert.equal(await items.count(), 8);
 assert.equal(await preview('Элемент 01').count(), 0);
 assert.equal(await allVideo.count(), 0);
 await next.click();
 await preview('Элемент 17').waitFor();
 assert.equal(await items.count(), 8);
 assert.equal(await preview('Элемент 09').count(), 0);
 assert.equal(await allVideo.count(), 0);
 assert.deepEqual((await stats()).video, []);
 await preview('Элемент 17').press('Enter');
 const dialog = page.getByRole('dialog', {name: 'Элемент 17'});
 await dialog.waitFor();
 await page.waitForFunction(() => {
  const player = document.querySelector('[data-workshop-video-preview]');
  return player && !player.paused && player.readyState >= 2 && player.currentTime > 0;
 });
 const first = await players.evaluate(video => ({url: video.currentSrc, muted: video.muted, loop: video.loop}));
 assert.equal(first.muted, true);
 assert.equal(first.loop, true);
 assert.equal(await allVideo.count(), 1);
 assert.deepEqual((await stats()).video, ['17']);
 const visibility = hidden =>
  page.evaluate(hidden => {
   Object.defineProperty(document, 'hidden', {configurable: true, value: hidden});
   document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
 await visibility(true);
 await page.waitForFunction(() => document.querySelector('video')?.paused);
 await visibility(false);
 await page.waitForFunction(() => !document.querySelector('video')?.paused);
 await page.emulateMedia({reducedMotion: 'reduce'});
 await players.waitFor({state: 'detached'});
 assert.equal(await dialog.locator('img').count(), 1);
 assert.equal((await stats()).revokedVideo.includes(first.url), true);
 assert.deepEqual((await stats()).video, ['17']);
 await dialog.getByRole('button', {name: 'Закрыть превью'}).click();
 await dialog.waitFor({state: 'hidden'});
 await page.emulateMedia({reducedMotion: 'no-preference'});
 await preview('Элемент 20').press('Enter');
 const pending = page.getByRole('dialog', {name: 'Элемент 20'});
 await pending.waitFor();
 await page.waitForFunction(() => globalThis.previewStats.video.includes('20'));
 await pending.getByRole('button', {name: 'Закрыть превью'}).click();
 await pending.waitFor({state: 'hidden'});
 await preview('Элемент 21').press('Enter');
 const unsupported = page.getByRole('dialog', {name: 'Элемент 21'});
 await unsupported.getByText('Видео не удалось воспроизвести. Показано изображение.', {exact: true}).waitFor();
 assert.equal(await unsupported.locator('img').count(), 1);
 assert.equal(await allVideo.count(), 0);
 await unsupported.getByRole('button', {name: 'Закрыть превью'}).click();
 await unsupported.waitFor({state: 'hidden'});
 await preview('Элемент 22').press('Enter');
 const scene = page.getByRole('dialog', {name: 'Элемент 22'});
 await scene.locator('img').waitFor();
 assert.equal(await allVideo.count(), 0);
 assert.deepEqual((await stats()).video, ['17', '20', '21']);
 await scene.getByRole('button', {name: 'Закрыть превью'}).click();
 await scene.waitFor({state: 'hidden'});
 await preview('Элемент 24').press('Enter');
 const withoutPoster = page.getByRole('dialog', {name: 'Элемент 24'});
 await withoutPoster.locator('video').waitFor();
 await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
 const lastUrl = await withoutPoster.locator('video').evaluate(video => video.currentSrc);
 await withoutPoster.getByRole('button', {name: 'Закрыть превью'}).click();
 await withoutPoster.waitFor({state: 'hidden'});
 assert.equal(await allVideo.count(), 0);
 assert.deepEqual(
  (await stats()).revokedVideo,
  [first.url, lastUrl],
  'a canceled read never creates a preview object URL'
 );
 await region.getByRole('tab', {name: 'Steam Workshop'}).click();
 await preview('Только онлайн').press('Enter');
 const online = page.getByRole('dialog', {name: 'Только онлайн'});
 await online.locator('img').waitFor();
 assert.equal(await allVideo.count(), 0);
 assert.deepEqual((await stats()).video, ['17', '20', '21', '24']);
 assert.deepEqual((await stats()).mutations, []);
 console.log(
  'PASS: 3 bounded pages, lazy posters, no pre-open media, single muted real WebM, hidden/reduced pause, canceled/error/scene/online fallback, decoder disposal and read-only previews'
 );
} finally {
 await browser.close();
}
