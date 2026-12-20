/* global window, localStorage */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1497';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
try {
 const page = await browser.newPage({viewport: {width: 1000, height: 760}});
 page.on('pageerror', error => console.error(error));
 page.on('response', r => {if (r.status() >= 500) console.error(r.status(), r.url());});
 await page.addInitScript(() => {
  const legacy = {id: '2981249186', title: 'Legacy fixture', kind: 'scene', tags: [], importKind: 'preview',
   previewMime: null, legacy: true, retryDownload: true};
  const owned = {...legacy, kind: 'video', importKind: 'video', legacy: false, retryDownload: false, managed: true};
  const external = {id: '765', title: 'External fixture', kind: 'image', tags: [], importKind: 'image', previewMime: null};
  const active = {mode: 'custom', asset: {id: 'a'.repeat(32), mime: 'video/mp4', source: 'desktop', workshopId: legacy.id}};
  let repaired = false, callbackId = 0;
  globalThis.calls = [];
  globalThis.decline = true;
  globalThis.inUse = true;
  window.confirm = () => !globalThis.decline;
  localStorage.setItem('sombra.wallpaper.v1.app', JSON.stringify(active));
  localStorage.setItem('sombra.wallpaper.v1.test-foreign', JSON.stringify({
   ...active, asset: {...active.asset, id: 'b'.repeat(32), workshopId: external.id}
  }));
  Object.defineProperty(window, 'isTauri', {value: true});
  window.__TAURI_INTERNALS__ = {
   transformCallback: () => ++callbackId,
   unregisterCallback: () => {},
   async invoke(name, args) {
    globalThis.calls.push({name, args});
    if (name.startsWith('plugin:window|')) return;
    if (name === 'workshop_downloader_status') return 'ready';
    if (name === 'read_wallpaper_catalog') return {
     items: [repaired ? owned : legacy, external], folder: 'Synthetic catalog', limited: false, external: true
    };
    if (name === 'download_workshop_item') {
     if (!args.retry || args.id !== legacy.id) throw new Error('Missing explicit legacy retry');
     repaired = true;
     return owned;
    }
    if (name === 'remove_wallpaper') return;
    if (name === 'remove_managed_workshop_item') {
     if (!repaired || args.id !== owned.id || !localStorage.getItem('sombra.wallpaper.v1.app'))
      throw new Error('Wrong removal sequence');
     if (globalThis.inUse) throw 'workshop-in-use';
     repaired = false;
     return 'removed';
    }
    if (name === 'prune_wallpapers') return 0;
    throw new Error('Unexpected mocked IPC: ' + name);
   }
  };
 });
 page.on('console', message => {if (message.type() === 'error') console.error(message.text());});
 const picker = page.getByRole('button', {name: 'Выбрать фон'});
 await page.goto(origin + '/scripts/fixtures/workshop-legacy-retry.html');
 try {
  await picker.waitFor({timeout: 5000});
 } catch {
  // A fresh Vite process may re-optimize dependencies during the first navigation.
  await page.reload();
 }
 await picker.click({timeout: 10000}).catch(async error => {console.error(await page.locator('body').innerText()); throw error;});
 const legacy = page.locator('li').filter({hasText: 'Legacy fixture'});
 const external = page.locator('li').filter({hasText: 'External fixture'});
 await external.locator('.workshop-card').click({button: 'right'});
 const unavailableExternal = page.getByRole('menuitem', {name: /Внешняя копия/});
 await unavailableExternal.waitFor();
 assert(await unavailableExternal.isDisabled());
 await page.keyboard.press('Escape');
 await legacy.locator('.workshop-card').click({button: 'right'});
 const unavailableLegacy = page.getByRole('menuitem', {name: /Старая копия/});
 await unavailableLegacy.waitFor();
 assert(await unavailableLegacy.isDisabled());
 assert.equal(await page.getByRole('menuitem', {name: 'Удалить скачанную копию'}).count(), 0);
 await page.getByRole('menuitem', {name: 'Скачать заново в Sombra'}).click();
 const apply = legacy.getByRole('button', {name: 'Установить: Legacy fixture'});
 await apply.waitFor();
 assert(await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app')).asset.workshopId === '2981249186'));
 await legacy.locator('.workshop-card').click({button: 'right'});
 await page.getByRole('menuitem', {name: 'Удалить скачанную копию'}).click();
 assert.equal(await page.evaluate(() => globalThis.calls.filter(({name}) => name === 'remove_managed_workshop_item').length), 0);
 await page.evaluate(() => {globalThis.decline = false;});
 await legacy.locator('.workshop-card').click({button: 'right'});
 await page.getByRole('menuitem', {name: 'Удалить скачанную копию'}).click();
 await page.getByRole('alert').getByText(/in use/).waitFor();
 assert(await apply.isVisible());
 assert(await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app')).asset.workshopId === '2981249186'));
 await page.evaluate(() => {globalThis.inUse = false;});
 await legacy.locator('.workshop-card').click({button: 'right'});
 await page.getByRole('menuitem', {name: /Удалить скачанную копию/}).click();
 await apply.waitFor({state: 'detached'});
 await legacy.getByRole('button', {name: 'Скачать заново в Sombra'}).waitFor({state: 'attached'});
 const final = await page.evaluate(() => ({
  app: localStorage.getItem('sombra.wallpaper.v1.app'),
  foreign: localStorage.getItem('sombra.wallpaper.v1.test-foreign'),
  calls: globalThis.calls
 }));
 assert.equal(JSON.parse(final.app).asset.workshopId, '2981249186');
 assert.equal(JSON.parse(final.foreign).asset.workshopId, '765');
 assert.deepEqual(final.calls.filter(({name}) => ['remove_wallpaper', 'remove_managed_workshop_item'].includes(name))
  .map(({name}) => name), ['remove_managed_workshop_item', 'remove_managed_workshop_item']);
 console.log('Legacy/external explanation, explicit retry, confirmed removal and safe refusal while active: PASS');
} finally {
 await browser.close();
}
