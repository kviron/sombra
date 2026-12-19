/* global document, window, getComputedStyle */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1487';
const fixture =
 '<!doctype html><html lang="ru"><body><div id="fixture" style="padding-top:48px"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></body></html>';
const browser = await chromium.launch({
 executablePath: process.env.CHROME_PATH,
 headless: true,
 args: ['--no-sandbox']
});
try {
 for (const viewport of [
  {width: 720, height: 520},
  {width: 1280, height: 940}
 ]) {
  const page = await browser.newPage({viewport, reducedMotion: 'reduce'});
  page.setDefaultTimeout(7500);
  await page.route('**/*', route => {
   const url = new URL(route.request().url());
   if (url.origin !== origin) return route.abort();
   if (url.pathname === '/catalog-stability-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
   return route.continue();
  });
  await page.addInitScript(() => {
   const calls = [];
   const callbacks = new Map();
   let callbackId = 0;
   let rejectTransfer;
   const pending = args => new Promise((resolve, reject) => calls.push({args, resolve, reject}));
   globalThis.catalogCalls = calls;
   globalThis.isTauri = true;
   window.__TAURI_INTERNALS__ = {
    transformCallback(callback) {
     const id = ++callbackId;
     callbacks.set(id, callback);
     return id;
    },
    unregisterCallback(id) {
     callbacks.delete(id);
    },
    invoke(command, args) {
     if (command === 'read_wallpaper_catalog') return pending({local: true});
     if (command === 'workshop_downloader_status') return Promise.resolve('ready');
     if (command === 'download_workshop_item') {
      return new Promise((_resolve, reject) => {
       rejectTransfer = reject;
       let index = 0;
       globalThis.emitWorkshopTransfer = message => callbacks.get(args.updates.id)({index: index++, message});
      });
     }
     if (command === 'cancel_workshop_download') {
      rejectTransfer({code: 'canceled'});
      return Promise.resolve();
     }
     if (command === 'remote_api' && args.request.op === 'steam_workshop_search') return pending(args.request);
     throw new Error('Unexpected mocked command: ' + command);
    }
   };
  });
  await page.goto(origin + '/catalog-stability-fixture');
  await page.evaluate(async () => {
   await import('/src/app/styles/index.css');
   const loaded = await import('/node_modules/.vite/deps/react.js');
   const react = loaded.default ?? loaded;
   const dom = await import('/node_modules/.vite/deps/react-dom_client.js');
   const {createRoot} = dom.default ?? dom;
   const {WallpaperCatalogPicker} = await import('/src/entities/wallpaper/ui/wallpaper-catalog-picker.tsx');
   document.documentElement.style.setProperty('--sombra-titlebar-bottom', '40px');
   createRoot(document.querySelector('#fixture')).render(
    react.createElement(
     react.Fragment,
     null,
     react.createElement(
      'header',
      {className: 'fixed top-0 z-[200] h-10 w-full', style: {pointerEvents: 'auto'}, 'data-native-title-bar': true},
      react.createElement(
       'button',
       {
        className: 'absolute top-0 right-0 size-10',
        onClick: () => {
         globalThis.titleClicks = (globalThis.titleClicks ?? 0) + 1;
        }
       },
       'Окно'
      )
     ),
     react.createElement(WallpaperCatalogPicker, {scope: 'app', group: false, disabled: false})
    )
   );
  });
  const call = (index, handle) =>
   page.evaluate(
    ({index, handle}) => {
     const next = globalThis.catalogCalls[index];
     if (handle === 'args') return next.args;
     if (handle?.error) next.reject(new Error(handle.error));
     else next.resolve(handle);
    },
    {index, handle}
   );
  const waitCall = index => page.waitForFunction(index => globalThis.catalogCalls.length > index, index);
  const remote = (id, title) => ({id, title, kind: 'video', tags: []});
  const catalog = page.getByRole('dialog', {name: 'Каталог обоев', exact: true});
  const workshop = catalog.getByRole('tab', {name: 'Steam Workshop'});
  const skeleton = catalog.locator('[data-slot=skeleton]');
  const absence = catalog.getByRole('heading', {name: 'Нет установленных фонов'});
  const closeTo = (actual, expected) =>
   assert(Math.abs(actual - expected) < 1, JSON.stringify({actual, expected, viewport}));
  const coords = await (async () => {
   await page.getByRole('button', {name: 'Выбрать фон'}).click();
   await catalog.waitFor();
   return catalog.boundingBox();
  })();
  async function stable() {
   const rect = await catalog.boundingBox();
   closeTo(rect.height, coords.height);
   closeTo(rect.y, coords.y);
   assert(rect.y >= 40 && rect.y + rect.height <= viewport.height);
  }

  await waitCall(0);
  assert.deepEqual(await call(0, 'args'), {local: true});
  assert.equal(await absence.count(), 0, 'pending local read is not empty');
  await call(0, {folder: 'synthetic', items: [], limited: false, external: false});
  await absence.waitFor();
  await stable();
  await catalog.getByRole('button', {name: 'Перейти в каталог'}).press('Enter');
  assert.equal(await workshop.getAttribute('aria-selected'), 'true');
  assert(await workshop.evaluate(tab => document.activeElement === tab));
  await skeleton.first().waitFor();
  assert.equal(await skeleton.count(), 6);
  assert.equal(await skeleton.first().evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.equal(await catalog.getByRole('listitem').count(), 0, 'skeleton is hidden from the accessibility tree');
  await stable();

  await waitCall(1);
  assert.equal((await call(1, 'args')).status_only, true);
  await call(1, {configured: true, catalogFilters: true, items: []});
  await waitCall(2);
  assert.equal((await call(2, 'args')).status_only, undefined);
  const first = Array.from({length: 8}, (_, index) => remote(String(1100 + index), 'Результат ' + index));
  await call(2, {configured: true, items: first, nextCursor: 'page-2'});
  const firstCard = catalog.getByText('Результат 0', {exact: true});
  await firstCard.waitFor();
  assert.equal(await skeleton.count(), 0);
  await stable();

  await catalog.getByRole('button', {name: 'Показать ещё'}).click();
  assert(await firstCard.isVisible());
  assert.equal(await skeleton.count(), 0);
  await waitCall(3);
  assert.equal((await call(3, 'args')).cursor, 'page-2');
  await call(3, {configured: true, items: [remote('1200', 'Вторая страница')]});
  await catalog.getByText('Вторая страница').waitFor();
  assert(await firstCard.isVisible());
  await stable();

  const filter = catalog.getByRole('combobox', {name: 'Тип обоев Steam'});
  await filter.click();
  await page.getByRole('option', {name: 'Сцены', exact: true}).click();
  assert(await firstCard.isVisible());
  assert.equal(await skeleton.count(), 0);
  await waitCall(4);
  assert.equal((await call(4, 'args')).kind, 'scene');
  await call(4, {configured: true, items: []});
  await catalog.getByText('Ничего не найдено.').waitFor();
  assert.equal(await firstCard.count(), 0);
  assert.equal(await skeleton.count(), 0);
  await stable();

  const search = catalog.getByRole('searchbox', {name: 'Поиск в Steam Workshop'});
  await search.fill('ошибка');
  await search.press('Enter');
  await waitCall(5);
  await call(5, {error: 'Синтетическая ошибка поиска'});
  await catalog.getByRole('alert').waitFor();
  assert.equal(await catalog.getByText('Ничего не найдено.').count(), 0);
  assert.equal(await skeleton.count(), 0);
  await stable();

  await search.fill('загрузка');
  await search.press('Enter');
  await waitCall(6);
  await call(6, {
   configured: true,
   items: Array.from({length: 5}, (_, index) =>
    remote(String(1300 + index), index === 0 ? 'Проверка QR' : 'Сосед ' + index)
   )
  });
  const card = catalog.getByRole('listitem').filter({hasText: 'Проверка QR'});
  const nextRow = catalog.getByRole('listitem').filter({hasText: 'Сосед 4'});
  const download = card.getByRole('button', {name: 'Скачать: Проверка QR'});
  await download.waitFor();
  const priorCard = await card.boundingBox();
  const priorNeighbor = await nextRow.boundingBox();
  await download.press('Enter');
  const progress = card.getByRole('progressbar', {name: 'Прогресс загрузки: Проверка QR'});
  await progress.waitFor();
  await page.waitForFunction(() => !!globalThis.emitWorkshopTransfer);
  const scope = card.locator('[data-slot=workshop-download-overlay]');
  assert(await scope.isVisible());
  assert.equal(await progress.getAttribute('aria-valuenow'), null);
  assert.equal(await progress.locator('svg').evaluate(svg => getComputedStyle(svg).animationName), 'none');
  const now = await progress.boundingBox();
  closeTo(now.x + now.width / 2, priorCard.x + priorCard.width / 2);
  closeTo(now.y + now.height / 2, priorCard.y + priorCard.height / 2);
  async function stableCard() {
   const rect = await card.boundingBox();
   const neighbor = await nextRow.boundingBox();
   closeTo(rect.height, priorCard.height);
   closeTo(neighbor.y - rect.y, priorNeighbor.y - priorCard.y);
  }
  await stableCard();
  await page.evaluate(() =>
   globalThis.emitWorkshopTransfer({
    state: 'qr',
    rows: Array.from({length: 29}, (_, i) => (i % 2 ? '1' : '0').repeat(29))
   })
  );
  const qr = page.getByRole('dialog', {name: 'Вход в Steam для загрузки'});
  await qr.waitFor();
  const qrRect = await qr.boundingBox();
  assert(qrRect.y >= 40 && qrRect.y + qrRect.height <= viewport.height);
  await page.mouse.click(viewport.width - 18, 15);
  assert(await qr.isVisible(), 'titlebar click must not close QR');
  await qr.getByRole('button', {name: 'Скрыть QR'}).click();
  await stableCard();
  await card.getByRole('button', {name: 'Показать QR'}).press('Enter');
  await qr.waitFor();
  await qr.getByRole('button', {name: 'Скрыть QR'}).click();
  await page.evaluate(() => globalThis.emitWorkshopTransfer({state: 'downloading', percent: 42}));
  await page.waitForFunction(
   () =>
    document
     .querySelector('[data-slot=workshop-download-overlay] [role=progressbar]')
     ?.getAttribute('aria-valuenow') === '42'
  );
  await stableCard();
  const cancel = card.getByRole('button', {name: 'Отменить загрузку: Проверка QR'});
  if (viewport.width === 720) await cancel.click();
  else await cancel.press('Enter');
  await card.getByRole('button', {name: 'Повторить загрузку: Проверка QR'}).waitFor();
  assert.equal(await progress.count(), 0);
  await stableCard();
  await stable();
  await page.mouse.click(viewport.width - 18, 15);
  await stable();
  assert((await page.evaluate(() => globalThis.titleClicks)) >= 1);
  console.log(
   'PASS',
   viewport,
   'installed empty/CTA, skeleton and reduced motion, pagination, filter, empty/error, stable dialog and transfer card, progress/cancel and nested QR/titlebar'
  );
  await page.close();
 }
} finally {
 await browser.close();
}
