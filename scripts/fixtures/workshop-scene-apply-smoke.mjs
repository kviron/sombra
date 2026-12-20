/* global document, window, HTMLCanvasElement, MutationObserver */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp, unlink, rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {makeLargeScene} from './workshop-scene-large.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1492';
const fixture =
 '<!doctype html><html lang="ru"><body><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></body></html>';
const mime = 'application/x-sombra-workshop-scene';

function sceneFixture() {
 const data = [
  [
   'scene.json',
   {
    general: {clearcolor: '0 0 0', orthogonalprojection: {width: 320, height: 180}},
    objects: [
     {
      id: 1,
      name: 'Sombra particles',
      origin: '160 90 0',
      angles: '0 0 0',
      scale: '1 1 1',
      particle: 'particles/evidence.json',
      visible: true
     }
    ]
   }
  ],
  [
   'particles/evidence.json',
   {
    blending: 'additive',
    maxcount: 18,
    starttime: 1,
    emitter: [{name: 'boxrandom', distancemax: '90 48 0', rate: 11}],
    initializer: [
     {name: 'lifetimerandom', min: 2, max: 4},
     {name: 'sizerandom', min: 9, max: 17},
     {name: 'velocityrandom', min: '8 -6 0', max: '20 11 0'},
     {name: 'colorrandom', min: '96 120 225', max: '190 225 255'}
    ],
    operator: [{name: 'movement', drag: 0}],
    renderer: [{name: 'sprite'}]
   }
  ]
 ];
 const entries = Object.fromEntries(data);
 // Real Scene nodes with unique IDs, including hidden layers as in ordinary user projects.
 // Only the first layer draws; a static poster cannot pass the animation assertions.
 entries['scene.json'].objects.push(
  ...Array.from({length: 270}, (_, index) => ({
   ...entries['scene.json'].objects[0],
   id: 100 + index,
   name: 'Hidden layer ' + index,
   visible: false
  }))
 );
 return entries;
}

const large = new Map();
const directory = process.env.SCENE_LARGE_FIXTURE
 ? await mkdtemp(path.join(tmpdir(), 'sombra-original-scene-'))
 : undefined;
if (directory) {
 for (const [id, variants] of [
  ['4', 3],
  ['5', 10]
 ]) {
  const name = path.join(directory, id + '.pkg');
  large.set(id.repeat(32), {name, resource: await makeLargeScene(name, sceneFixture(), variants)});
 }
}
const browser = await chromium.launch({
 executablePath: process.env.CHROME_PATH,
 headless: true,
 args: ['--no-sandbox', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
try {
 const page = await browser.newPage({viewport: {width: 940, height: 560}});
 const outside = [];
 const entryReads = [];
 const consoleErrors = [];
 page.on('console', message => {
  if (message.type() === 'error') consoleErrors.push(message.text());
 });
 page.on('pageerror', error => consoleErrors.push(String(error)));
 await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) {
   outside.push(url.origin);
   return route.abort();
  }
  if (url.pathname === '/scene-entry-fixture') {
   const id = url.searchParams.get('id');
   const name = url.searchParams.get('name');
   const source = large.get(id);
   if (!source) return route.abort();
   const bytes = await source.resource.read(name);
   entryReads.push({id, name, size: bytes.length});
   return route.fulfill({body: bytes, contentType: 'application/octet-stream'});
  }
  if (url.pathname === '/scene-apply-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
  return route.continue();
 });
 await page.addInitScript(
  ({entries, mime, largeIds}) => {
   // Retain buffers only for pixel checks in the supervised synthetic fixture.
   const realGetContext = HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext = function (type, config) {
    return realGetContext.call(this, type, type === 'webgl2' ? {...config, preserveDrawingBuffer: true} : config);
   };
   if (window !== window.top) return;
   const items = [
    {id: '8001', title: 'Живая сцена', kind: 'scene', importKind: 'scene', tags: []},
    {id: '8002', title: 'Невалидная сцена', kind: 'scene', importKind: 'scene', tags: []},
    {id: '8003', title: 'Медленная сцена', kind: 'scene', importKind: 'scene', tags: []},
    {id: '8004', title: 'Сцена без движения', kind: 'scene', importKind: 'scene', tags: []},
    {id: '8005', title: 'Другая сцена', kind: 'scene', importKind: 'scene', tags: []}
   ];
   if (largeIds.length)
    items.push(
     {id: '8006', title: 'Large 60 MiB', kind: 'scene', importKind: 'scene', tags: []},
     {id: '8007', title: 'Large 200 MiB', kind: 'scene', importKind: 'scene', tags: []}
    );
   const good = 'c'.repeat(32);
   const bad = 'd'.repeat(32);
   const slow = 'e'.repeat(32);
   const reduced = 'f'.repeat(32);
   const another = 'a'.repeat(32);
   globalThis.isTauri = true;
   globalThis.sceneCalls = [];
   window.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
     globalThis.sceneCalls.push({command, id: args?.id});
     if (command === 'remote_api' && args.request.op === 'steam_workshop_search') {
      return {configured: true, items: items.map(item => ({...item, previewUrl: null}))};
     }
     if (command === 'workshop_downloader_status') return 'missing';
     if (command === 'read_wallpaper_catalog') return {folder: 'synthetic', items, limited: false, external: false};
     if (command === 'import_wallpaper_catalog')
      return {
       id: [good, bad, slow, reduced, another, ...largeIds][items.findIndex(item => item.id === args.id)],
       mime,
       source: 'desktop'
      };
     if (command === 'open_wallpaper_scene') {
      if (args.id === slow)
       await new Promise(resolve => {
        globalThis.releaseSlowScene = resolve;
       });
      if (args.id === bad) throw new Error('incompatible scene fixture');
      return args.id;
     }
     if (command === 'read_wallpaper_scene_entry') {
      if (largeIds.includes(args.token)) {
       const query = new URLSearchParams({id: args.token, name: args.name});
       return (await fetch('/scene-entry-fixture?' + query)).arrayBuffer();
      }
      const item = entries[args.name];
      return new TextEncoder().encode(item ? JSON.stringify(item) : '').buffer;
     }
     if (['release_wallpaper_scene', 'keep_wallpaper_scene', 'cancel_wallpaper_scene_copy'].includes(command))
      return undefined;
     if (command === 'read_wallpaper') {
      if (args.id === '1'.repeat(32) || args.id === '2'.repeat(32)) {
       const canvas = document.createElement('canvas');
       canvas.width = canvas.height = 16;
       const context = canvas.getContext('2d');
       context.fillStyle = '#283b72';
       context.fillRect(0, 0, 16, 16);
       const base64 = canvas.toDataURL(args.id[0] === '2' ? 'image/webp' : 'image/png').split(',')[1];
       return Uint8Array.from(atob(base64), character => character.charCodeAt(0)).buffer;
      }
      throw new Error('Full scene reading is not available in the indexed path');
     }
     if (command === 'remove_wallpaper') return undefined;
     throw new Error('Unexpected mocked command: ' + command);
    }
   };
  },
  {entries: sceneFixture(), mime, largeIds: [...large.keys()]}
 );

 await page.goto(origin + '/scene-apply-fixture');
 await page.evaluate(async () => {
  await import('/src/app/styles/index.css');
  const loaded = await import('/node_modules/.vite/deps/react.js');
  const react = loaded.default ?? loaded;
  const dom = await import('/node_modules/.vite/deps/react-dom_client.js');
  const {createRoot} = dom.default ?? dom;
  const {WallpaperCatalogPicker} = await import('/src/entities/wallpaper/ui/wallpaper-catalog-picker.tsx');
  const {enterGroupWallpaper} = await import('/src/entities/wallpaper/index.ts');
  const {setWallpaper} = await import('/src/entities/wallpaper/model/wallpaper.ts');
  const {AppBackground} = await import('/src/app/providers/ThemeProvider/ui/AppBackground.tsx');
  const {ThemeProvider} = await import('/src/app/providers/ThemeProvider/ui/ThemeProvider.tsx');
  const {Toaster} = await import('/src/shared/ui/sonner.tsx');
  const {LegacyBackgroundContext} = await import('/src/app/providers/ThemeProvider/lib/legacy-background-context.ts');
  const h = react.createElement;
  const root = createRoot(document.querySelector('#fixture'));
  globalThis.fixtureSelectNone = () => setWallpaper('app', {mode: 'none'});
  globalThis.fixtureSetGroup = async kind => {
   if (!kind) {
    enterGroupWallpaper();
    return;
   }
   const scope = 'synthetic-group';
   const sharedHash = 'synthetic-version';
   const asset = id => ({id: id.repeat(32), mime: id === '1' ? 'image/png' : 'image/webp', source: 'desktop'});
   if (kind === 'personal') await setWallpaper(scope, {mode: 'custom', asset: asset('1')});
   else {
    await setWallpaper(scope);
    localStorage.setItem(
     'sombra.wallpaper.shared.v1.' + scope,
     JSON.stringify({
      hash: sharedHash,
      seen: Date.now(),
      selection: {mode: 'custom', asset: asset('2')}
     })
    );
   }
   enterGroupWallpaper({
    group: 'test-group',
    account: 'fixture',
    scope,
    sharedHash: kind === 'shared' ? sharedHash : undefined
   });
  };
  globalThis.showSceneCatalog = (opened = true) =>
   root.render(
    h(
     ThemeProvider,
     null,
     h(
      LegacyBackgroundContext.Provider,
      {
       value: {backgroundBusy: false, removeBackground: async () => {}}
      },
      h(AppBackground),
      h(Toaster),
      opened ? h(WallpaperCatalogPicker, {scope: 'app', group: false, disabled: false}) : null
     )
    )
   );
  globalThis.showSceneCatalog();
 });

 const dialog = page.getByRole('dialog', {name: 'Каталог обоев'});
 const picker = page.getByRole('button', {name: 'Выбрать фон'});
 const frame = page.locator('[data-wallpaper-transition=presented] [data-workshop-scene-layer] iframe');
 await picker.click();
 await dialog.getByRole('button', {name: 'Установить: Живая сцена'}).click();
 try {
  await frame.waitFor({timeout: 18000});
 } catch (error) {
  console.error(
   JSON.stringify({
    consoleErrors,
    text: await dialog.innerText(),
    calls: await page.evaluate(() => globalThis.sceneCalls),
    outside
   })
  );
  throw error;
 }
 assert(await dialog.isVisible(), 'applying must not close the catalog');
 await frame.waitFor();
 assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
 const canvas = frame.contentFrame().locator('canvas');
 await canvas.waitFor();
 async function sample() {
  return canvas.evaluate(canvas => {
   const sample = document.createElement('canvas');
   sample.width = 160;
   sample.height = 90;
   const ctx = sample.getContext('2d', {willReadFrequently: true});
   ctx.drawImage(canvas, 0, 0, 160, 90);
   const pixels = ctx.getImageData(0, 0, 160, 90).data;
   let hash = 0,
    lit = 0;
   for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] || pixels[i + 1] || pixels[i + 2]) ++lit;
    hash = (Math.imul(hash, 31) + pixels[i] + pixels[i + 1] * 7 + pixels[i + 2] * 19) >>> 0;
   }
   return {hash, lit};
  });
 }
 let first = await sample();
 for (let tries = 0; first.lit < 20 && tries < 20; tries++) {
  await new Promise(resolve => setTimeout(resolve, 100));
  first = await sample();
 }
 await new Promise(resolve => setTimeout(resolve, 600));
 const second = await sample();
 assert(first.lit > 20 && second.lit > 20 && first.hash !== second.hash);
 assert.equal(
  await canvas.evaluate(async () => {
   try {
    void window.parent.document.body;
    return false;
   } catch {
    /* The opaque frame must not be able to read the application. */
   }
   try {
    await fetch('https://outside.invalid/sombra');
    return false;
   } catch {
    return true;
   }
  }),
  true
 );
 assert.deepEqual(outside, []);
 assert(await page.evaluate(() => globalThis.sceneCalls.some(call => call.command === 'read_wallpaper_scene_entry')));
 assert(await page.evaluate(() => !globalThis.sceneCalls.some(call => call.command === 'read_wallpaper')));

 const selection = () => page.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app'));
 const good = await selection();
 assert.equal(JSON.parse(good).asset.mime, mime);
 const applyToast = page.locator('[data-sonner-toast]').filter({hasText: 'Не удалось установить фон'});
 await dialog.getByRole('tab', {name: 'Steam Workshop'}).click();
 const height = (await dialog.boundingBox()).height;
 await dialog.getByRole('button', {name: 'Установить: Невалидная сцена'}).click();
 await applyToast.waitFor({timeout: 18000});
 assert.equal(await applyToast.count(), 1);
 assert.equal(await dialog.getByRole('alert').count(), 0, 'no deferred catalog banner');
 assert.equal((await dialog.boundingBox()).height, height, 'toast does not resize the catalog');
 await dialog.getByRole('tab', {name: 'Установленные'}).click();
 assert.equal(await dialog.getByRole('alert').count(), 0, 'switching tabs does not reveal the Apply error');
 await dialog.getByRole('button', {name: 'Установить: Невалидная сцена'}).click();
 await page.waitForFunction(
  () =>
   globalThis.sceneCalls.filter(call => call.command === 'remove_wallpaper' && call.id === 'd'.repeat(32)).length === 2
 );
 assert.equal(await applyToast.count(), 1, 'repeated explicit failure updates the same toast');
 assert.equal(await selection(), good, 'invalid scene must not overwrite the animated background');
 assert.equal(await frame.count(), 1);
 assert(
  await page.evaluate(() =>
   globalThis.sceneCalls.some(call => call.command === 'remove_wallpaper' && call.id === 'd'.repeat(32))
  )
 );
 await dialog.getByRole('button', {name: 'Установить: Медленная сцена'}).click();
 await page.waitForFunction(() => !!globalThis.releaseSlowScene);
 await page.evaluate(() => {
  globalThis.showSceneCatalog(false);
 });
 await dialog.waitFor({state: 'hidden'});
 await page.evaluate(() => globalThis.releaseSlowScene());
 await page.waitForFunction(() =>
  globalThis.sceneCalls.some(call => call.command === 'remove_wallpaper' && call.id === 'e'.repeat(32))
 );
 assert.equal(await selection(), good, 'a dismissed selection cannot replace the current scene');
 await applyToast.waitFor({state: 'detached'});
 await page.evaluate(() => {
  globalThis.releaseSlowScene = undefined;
  globalThis.showSceneCatalog();
 });
 await picker.click();
 await dialog.getByRole('button', {name: 'Установить: Медленная сцена'}).click();
 await page.waitForFunction(() => !!globalThis.releaseSlowScene);
 await page.evaluate(async () => {
  await globalThis.fixtureSelectNone();
  globalThis.releaseSlowScene();
 });
 await page.waitForFunction(
  () =>
   globalThis.sceneCalls.filter(call => call.command === 'remove_wallpaper' && call.id === 'e'.repeat(32)).length === 2
 );
 assert.equal(JSON.parse(await selection()).mode, 'none', 'a newer wallpaper change wins over verification');
 await dialog.getByRole('button', {name: 'Установить: Живая сцена'}).click();
 await page.waitForFunction(() => localStorage.getItem('sombra.wallpaper.v1.app')?.includes('c'.repeat(32)));
 await page.evaluate(() => {
  globalThis.sawFade = false;
  const observer = new MutationObserver(() => {
   if (document.querySelector('[data-wallpaper-transition=previous]')) {
    globalThis.sawFade = true;
    observer.disconnect();
   }
  });
  observer.observe(document.querySelector('[data-wallpaper-crossfade]'), {
   attributes: true,
   childList: true,
   subtree: true
  });
 });
 await dialog.getByRole('button', {name: 'Установить: Другая сцена'}).click();
 await page.waitForFunction(
  () => globalThis.sawFade && localStorage.getItem('sombra.wallpaper.v1.app')?.includes('a'.repeat(32))
 );
 await page.locator('[data-wallpaper-transition=previous]').waitFor({state: 'detached'});
 assert.equal(await frame.count(), 1);
 await page.emulateMedia({reducedMotion: 'reduce'});
 await dialog.getByRole('button', {name: 'Установить: Сцена без движения'}).click();
 await page.waitForFunction(() => localStorage.getItem('sombra.wallpaper.v1.app')?.includes('f'.repeat(32)));
 assert.equal(await page.locator('[data-wallpaper-transition=previous]').count(), 0);
 assert(await frame.isVisible());
 // Both real AppBackground group priorities must remain on-screen while global Apply completes.
 for (const [kind, title, appliedId] of [
  ['personal', 'Живая сцена', 'c'],
  ['shared', 'Другая сцена', 'a']
 ]) {
  const target = 'Установить: ' + title;
  await page.evaluate(kind => globalThis.fixtureSetGroup(kind), kind);
  const groupMedia = page.locator(`[data-wallpaper-transition=presented] [data-wallpaper-source="${kind}-group"]`);
  await groupMedia.waitFor({timeout: 6500}).catch(async error => {
   console.error(
    JSON.stringify(
     await page.evaluate(() => ({
      state: localStorage.getItem('sombra.wallpaper.v1.synthetic-group'),
      calls: globalThis.sceneCalls.slice(-12),
      layers: [...document.querySelectorAll('[data-wallpaper-source]')].map(e => [
       e.dataset.wallpaperSource,
       e.querySelector('img')?.naturalWidth
      ]),
      html: document.querySelector('[data-wallpaper-crossfade]')?.outerHTML.slice(0, 450)
     }))
    )
   );
   console.error(consoleErrors.slice(-12));
   throw error;
  });
  await dialog.getByRole('button', {name: target, exact: true}).click();
  await page.waitForFunction(id => localStorage.getItem('sombra.wallpaper.v1.app')?.includes(id.repeat(32)), appliedId);
  assert(await groupMedia.isVisible(), 'global background must not replace the active group');
  assert.equal(await frame.count(), 0, 'no global scene presented above the active group');
  await page.locator('[data-wallpaper-transition=standby]').waitFor({state: 'detached'});
  assert(await dialog.isVisible());
 }
 await page.evaluate(() => globalThis.fixtureSetGroup());
 await frame.waitFor();
 for (const [index, [id, {resource}]] of [...large].entries()) {
  await dialog
   .getByRole('button', {name: index === 0 ? 'Установить: Large 60 MiB' : 'Установить: Large 200 MiB'})
   .click();
  await page.waitForFunction(id => localStorage.getItem('sombra.wallpaper.v1.app')?.includes(id), id, {timeout: 22000});
  const painted = await sample();
  await page.waitForTimeout(300);
  const fixed = await sample();
  const read = entryReads.filter(entry => entry.id === id);
  const total = read.reduce((sum, entry) => sum + entry.size, 0);
  assert(resource.size > (index ? 200 : 60) * 1024 * 1024);
  assert(read.some(entry => entry.name.endsWith('variant-0.tex') && entry.size > 16 * 1024 * 1024));
  assert(total < 24 * 1024 * 1024 && total < resource.size, JSON.stringify(read));
  assert(
   painted.lit > 9000 && painted.hash === fixed.hash,
   'real .tex visible in the first drawn frame, held under reduced motion: ' + JSON.stringify(painted)
  );
  console.log('PASS scene sampled from disk:', resource.size, 'archive bytes,', total, 'entry bytes delivered');
 }
 console.log(
  'PASS scene Apply: isolated animation, failed/dismissed/stale candidates preserve prior, actual first frame, fade, reduced motion and both group wallpaper priorities'
 );
} finally {
 await browser.close();
 if (directory) {
  for (const {name, resource} of large.values()) {
   await resource.close();
   await unlink(name);
  }
  await rmdir(directory);
 }
}
