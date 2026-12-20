/* global document, window */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1497';
const fixture =
 '<!doctype html><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script>';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
try {
 const page = await browser.newPage({viewport: {width: 1100, height: 760}});
 await page.route(origin + '/scope-fixture', route => route.fulfill({body: fixture, contentType: 'text/html'}));
 await page.addInitScript(() => {
  globalThis.calls = [];
  let folder = 'old';
  let pendingRead = true;
  let staleNext = false;
  let callbackId = 0;
  function rows(folder) {
   return {
    folder,
    limited: false,
    external: true,
    items: [
     {
      id: '7812',
      title: folder + '-source',
      kind: 'video',
      importKind: 'video',
      tags: [],
      ...(folder === 'new' ? {legacy: true, retryDownload: true} : {})
     }
    ]
   };
  }
  window.isTauri = true;
  window.__TAURI_INTERNALS__ = {
   transformCallback: () => ++callbackId,
   unregisterCallback() {},
   invoke(command, args) {
    globalThis.calls.push({command, args, folder});
    if (command === 'read_wallpaper_catalog') {
     const original = rows(folder);
     if (staleNext) {
      staleNext = false;
      return new Promise(resolve => {
       globalThis.lateRepairScan = () => resolve(original);
      });
     }
     if (!pendingRead || folder !== 'old') return Promise.resolve(original);
     return new Promise(resolve => {
      globalThis.oldReads ??= [];
      globalThis.oldReads.push(() => resolve(original));
     });
    }
    if (command === 'workshop_downloader_status') return Promise.resolve('ready');
    if (command === 'download_workshop_item') {
     if (!args.retry) return Promise.reject(new Error('expected explicit repair'));
     folder = 'repair';
     return Promise.resolve(rows(folder).items[0]);
    }
    if (command === 'pick_wallpaper_catalog')
     return new Promise(resolve => {
      globalThis.changeFolder = () => {
       folder = 'new';
       resolve(rows(folder));
      };
     });
    if (command === 'import_wallpaper_catalog')
     return Promise.resolve({
      id: 'b'.repeat(32),
      mime: 'video/mp4',
      source: 'desktop'
     });
    return Promise.resolve();
   }
  };
  globalThis.freezeNextScan = () => {
   staleNext = true;
  };
  globalThis.autoFinishOldReads = () => {
   pendingRead = false;
   globalThis.oldReads.splice(0).forEach(finish => finish());
  };
 });
 await page.goto(origin + '/scope-fixture');
 await page.evaluate(async () => {
  await import('/src/app/styles/index.css');
  const loaded = await import('/node_modules/.vite/deps/react.js');
  const react = loaded.default ?? loaded;
  const dom = await import('/node_modules/.vite/deps/react-dom_client.js');
  const {createRoot} = dom.default ?? dom;
  const {WorkshopCatalog} = await import('/src/entities/wallpaper/ui/workshop-catalog.tsx');
  const h = react.createElement;
  const root = createRoot(document.querySelector('#fixture'));
  globalThis.renderScopes = (showA = true) =>
   root.render(
    h(
     'div',
     null,
     showA &&
      h('section', {id: 'scope-a'}, h(WorkshopCatalog, {scope: 'scope-a', embedded: true, initiallyOpen: true})),
     h('section', {id: 'scope-b'}, h(WorkshopCatalog, {scope: 'scope-b', embedded: true, initiallyOpen: true}))
    )
   );
  globalThis.renderScopes();
 });
 const a = page.locator('#scope-a');
 const b = page.locator('#scope-b');
 const actions = (scope, source) => scope.getByRole('button', {name: 'Установить: ' + source + '-source', exact: true});
 await page.waitForFunction(() => globalThis.oldReads?.length === 2);
 await page.evaluate(() => globalThis.oldReads.splice(0).forEach(finish => finish()));
 await actions(a, 'old').waitFor();
 await actions(b, 'old').waitFor();

 await page.evaluate(() => globalThis.renderScopes(false));
 await a.waitFor({state: 'detached'});
 await page.evaluate(() => globalThis.renderScopes());
 await page.waitForFunction(() => globalThis.oldReads.length === 1);
 await a.getByText('old-source', {exact: true}).waitFor();
 assert.equal(await actions(a, 'old').count(), 0, 'old warmed record has no actionable bare ID');
 const change = b.getByRole('button', {name: 'Сменить папку'});
 await change.click();
 assert.equal(await actions(b, 'old').count(), 0, 'all source consumers freeze actions while a mutation is pending');
 await page.evaluate(() => globalThis.changeFolder());
 await actions(a, 'new').waitFor();
 await actions(b, 'new').waitFor();
 await page.evaluate(() => globalThis.autoFinishOldReads());
 await actions(a, 'new').click();
 assert.equal(await actions(a, 'old').count(), 0);
 const imports = await page.evaluate(() =>
  globalThis.calls.filter(call => call.command === 'import_wallpaper_catalog')
 );
 assert.equal(imports.length, 1);
 assert.equal(imports[0].folder, 'new');
 // B's old read resolves only after A has confirmed/acknowledged the newer repair.
 await page.evaluate(() => globalThis.freezeNextScan());
 await b.getByRole('button', {name: 'Проверить загрузки'}).click();
 await page.waitForFunction(() => !!globalThis.lateRepairScan);
 await actions(a, 'new').click({button: 'right'});
 await page.getByRole('menuitem', {name: 'Скачать заново в Sombra'}).click();
 assert(
  await page.evaluate(() => globalThis.calls.some(call => call.command === 'download_workshop_item' && call.args.retry))
 );
 await actions(a, 'repair').waitFor();
 await page.evaluate(() => globalThis.lateRepairScan());
 await actions(b, 'repair').waitFor();
 assert.equal(await actions(b, 'new').count(), 0, 'old repair scan cannot restore same-ID actions');
 console.log(
  'PASS warm scopes: folder change and published retry invalidate both caches; late old same-ID responses lose even after peer acknowledgement'
 );
} finally {
 await browser.close();
}
