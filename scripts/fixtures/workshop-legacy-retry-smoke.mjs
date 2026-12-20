/* global window, document */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1497';
const fault = process.env.WORKSHOP_REMOVE_FIXTURE ?? 'none';
const browser = await chromium.launch({
 executablePath: process.env.CHROME_PATH,
 headless: true,
 args: ['--no-sandbox']
});
try {
 const page = await browser.newPage({viewport: {width: 1000, height: 760}});
 page.on('pageerror', error => console.error(error));
 page.on('response', r => {
  if (r.status() >= 500) console.error(r.status(), r.url());
 });
 await page.addInitScript(fault => {
  const legacy = {
   id: '2981249186',
   title: 'Legacy fixture',
   kind: 'scene',
   tags: [],
   importKind: 'preview',
   previewMime: null,
   legacy: true,
   retryDownload: true
  };
  const owned = {...legacy, kind: 'image', importKind: 'image', legacy: false, retryDownload: false, managed: true};
  const external = {
   id: '765',
   title: 'External fixture',
   kind: 'image',
   tags: [],
   importKind: 'image',
   previewMime: null
  };
  const active = {
   mode: 'custom',
   asset: {id: 'a'.repeat(32), mime: 'image/png', source: 'desktop', workshopId: legacy.id}
  };
  let repaired = false,
   callbackId = 0;
  globalThis.calls = [];
  globalThis.inUse = true;
  let pendingLease = true;
  let committed = false;
  const removeItem = window.Storage.prototype.removeItem;
  window.Storage.prototype.removeItem = function (key) {
   if (committed && fault === 'persistence' && key === 'sombra.wallpaper.v1.app')
    throw new Error('Synthetic preference write fault');
   return removeItem.call(this, key);
  };
  window.confirm = () => {
   throw new Error('Unexpected native confirm');
  };
  if (!sessionStorage.getItem('seededFixture')) {
   sessionStorage.setItem('seededFixture', '1');
   localStorage.setItem('sombra.wallpaper.v1.app', JSON.stringify(active));
  }
  localStorage.setItem(
   'sombra.wallpaper.v1.test-foreign',
   JSON.stringify({
    ...active,
    asset: {...active.asset, id: 'b'.repeat(32), workshopId: external.id}
   })
  );
  Object.defineProperty(window, 'isTauri', {value: true});
  const assertNative = condition => {
   if (!condition) throw new Error('Wrong active removal ordering');
  };
  window.__TAURI_INTERNALS__ = {
   transformCallback: () => ++callbackId,
   unregisterCallback: () => {},
   async invoke(name, args) {
    globalThis.calls.push({name, args});
    if (name.startsWith('plugin:window|')) return;
    if (name === 'workshop_downloader_status') return 'ready';
    if (name === 'read_wallpaper_catalog')
     return {
      items: [repaired ? owned : legacy, external],
      folder: 'Synthetic catalog',
      limited: false,
      external: true
     };
    if (name === 'download_workshop_item') {
     if (!args.retry || args.id !== legacy.id) throw new Error('Missing explicit legacy retry');
     repaired = true;
     return owned;
    }
    if (name === 'open_wallpaper_scene') throw new Error('Synthetic newer wallpaper cannot present a frame');
    if (name === 'read_wallpaper' && args.id === active.asset.id && sessionStorage.getItem('nativeCommittedFixture')) {
     throw new Error('Synthetic durable retirement of the exact old cache asset');
    }
    if (name === 'read_wallpaper' || name === 'read_bundled_wallpaper') {
     const canvas = document.createElement('canvas');
     canvas.width = canvas.height = 16;
     const context = canvas.getContext('2d');
     context.fillStyle = name === 'read_wallpaper' ? '#624693' : '#283b72';
     context.fillRect(0, 0, 16, 16);
     const data = canvas.toDataURL('image/png').split(',')[1];
     return Uint8Array.from(atob(data), character => character.charCodeAt(0)).buffer;
    }
    if (name === 'release_workshop_removal') return;
    if (name === 'remove_wallpaper') {
     assertNative(localStorage.getItem('sombra.wallpaper.v1.app') === null && !repaired);
     return;
    }
    if (name === 'prepare_workshop_removal') {
     if (!repaired || args.id !== owned.id || !localStorage.getItem('sombra.wallpaper.v1.app'))
      throw new Error('Wrong removal sequence');
     if (globalThis.inUse) throw 'workshop-in-use';
     assertNative(args.asset === active.asset.id);
     return 'fixture-ticket';
    }
    if (name === 'commit_workshop_removal') {
     assertNative(args.ticket === 'fixture-ticket' && localStorage.getItem('sombra.wallpaper.v1.app'));
     if (pendingLease) {
      pendingLease = false;
      throw 'workshop-in-use';
     }
     repaired = false;
     committed = true;
     sessionStorage.setItem('nativeCommittedFixture', '1');
     if (fault === 'newer-intent') globalThis.fixtureBeginNewWallpaper();
     return 'removed';
    }
    if (name === 'prune_wallpapers') return 0;
    throw new Error('Unexpected mocked IPC: ' + name);
   }
  };
 }, fault);
 page.on('console', message => {
  if (message.type() === 'error') console.error(message.text());
 });
 const picker = page.getByRole('button', {name: 'Выбрать фон'});
 await page.goto(origin + '/scripts/fixtures/workshop-legacy-retry.html');
 try {
  await picker.waitFor({timeout: 5000});
 } catch {
  // A fresh Vite process may re-optimize dependencies during the first navigation.
  await page.reload();
 }
 await picker.click({timeout: 10000}).catch(async error => {
  console.error(await page.locator('body').innerText());
  throw error;
 });
 const selectedLayer = page.locator('[data-wallpaper-transition=presented] [data-wallpaper-source=app] img');
 const defaultLayer = page.locator('[data-wallpaper-source=bundled] img');
 await selectedLayer.waitFor();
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
 assert(
  await page.evaluate(
   () => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app')).asset.workshopId === '2981249186'
  )
 );
 await legacy.locator('.workshop-card').click({button: 'right'});
 await page.getByRole('menuitem', {name: 'Удалить скачанную копию'}).click();
 const consent = page.getByRole('alertdialog', {name: 'Подтвердите действие'});
 await consent.getByRole('button', {name: 'Отмена'}).click();
 assert.equal(
  await page.evaluate(() => globalThis.calls.filter(({name}) => name === 'prepare_workshop_removal').length),
  0
 );
 await legacy.locator('.workshop-card').click({button: 'right'});
 await page.getByRole('menuitem', {name: 'Удалить скачанную копию'}).click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await page
  .getByRole('alert')
  .getByText(/другом окне/)
  .waitFor();
 assert(await selectedLayer.isVisible());
 assert(await apply.isVisible());
 assert(
  await page.evaluate(
   () => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app')).asset.workshopId === '2981249186'
  )
 );
 await page.evaluate(() => {
  globalThis.inUse = false;
 });
 await legacy.locator('.workshop-card').click({button: 'right'});
 await page.getByRole('menuitem', {name: /Удалить скачанную копию/}).click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await apply.waitFor({state: 'detached'});
 await legacy.getByRole('button', {name: 'Скачать заново в Sombra'}).waitFor({state: 'attached'});
 if (fault === 'newer-intent') await page.waitForFunction(() => !!globalThis.fixtureNewStageFailed);
 const final = await page.evaluate(() => ({
  app: localStorage.getItem('sombra.wallpaper.v1.app'),
  foreign: localStorage.getItem('sombra.wallpaper.v1.test-foreign'),
  calls: globalThis.calls
 }));
 await defaultLayer.waitFor({timeout: 6000}).catch(async error => {
  console.error(
   JSON.stringify({
    final,
    layers: await page
     .locator('[data-wallpaper-source]')
     .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-wallpaper-source')))
   })
  );
  throw error;
 });
 if (fault === 'none') assert.equal(final.app, null);
 else assert.equal(JSON.parse(final.app).asset.workshopId, '2981249186');
 if (fault === 'persistence')
  await page
   .getByRole('status')
   .getByText(/не удалось сохранить стандартный фон/)
   .waitFor();
 assert.equal(JSON.parse(final.foreign).asset.workshopId, '765');
 assert.deepEqual(
  final.calls
   .filter(({name}) =>
    ['remove_wallpaper', 'prepare_workshop_removal', 'commit_workshop_removal', 'release_workshop_removal'].includes(
     name
    )
   )
   .map(({name}) => name),
  [
   'prepare_workshop_removal',
   'prepare_workshop_removal',
   'commit_workshop_removal',
   'commit_workshop_removal',
   ...(fault === 'none' ? ['remove_wallpaper'] : []),
   'release_workshop_removal'
  ]
 );
 if (fault !== 'none') {
  await page.reload();
  await defaultLayer.waitFor();
  assert.equal(
   await selectedLayer.count(),
   0,
   'restart must not resurrect selected cache after a committed native removal'
  );
  assert.equal(
   JSON.parse(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app'))).asset.workshopId,
   '2981249186'
  );
 }
 console.log(
  'Legacy/external protection, explicit retry, rejected active preflight and accepted active deletion with neutral default: PASS (' +
   fault +
   ')'
 );
} finally {
 await browser.close();
}
