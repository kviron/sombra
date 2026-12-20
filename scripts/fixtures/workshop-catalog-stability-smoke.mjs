/* global document, window, getComputedStyle */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1487';
const fixture =
 '<!doctype html><html lang="ru"><body><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></body></html>';
const endpoint = process.env.WEBVIEW2_FIXTURE_CDP_URL;
const browser = endpoint
 ? await chromium.connectOverCDP(endpoint)
 : await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox']});
const attachedPage = endpoint ? browser.contexts()[0]?.pages()[0] : undefined;
try {
 for (const {viewport, fallback} of [
  {viewport: {width: 720, height: 520}},
  {viewport: {width: 1280, height: 940}},
  {viewport: {width: 720, height: 520}, fallback: true}
 ]) {
  const page = attachedPage ?? (await browser.newPage({viewport, reducedMotion: 'reduce'}));
  if (attachedPage) {
   await page.unrouteAll();
   await page.setViewportSize(viewport);
   await page.emulateMedia({reducedMotion: 'reduce'});
  }
  page.setDefaultTimeout(7500);
  await page.route('**/*', route => {
   const url = new URL(route.request().url());
   if (url.origin !== origin) return route.abort();
   if (url.pathname === '/catalog-stability-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
   return route.continue();
  });
  await page.addInitScript(fallback => {
   const calls = [];
   const callbacks = new Map();
   let callbackId = 0;
   let rejectTransfer;
   const pending = args => new Promise((resolve, reject) => calls.push({args, resolve, reject}));
   globalThis.catalogCalls = calls;
   globalThis.titlebarCommands = [];
   globalThis.isTauri = true;
   window.__TAURI_INTERNALS__ = {
    metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main', windowLabel: 'main'}},
    transformCallback(callback) {
     const id = ++callbackId;
     callbacks.set(id, callback);
     return id;
    },
    unregisterCallback(id) {
     callbacks.delete(id);
    },
    invoke(command, args) {
     if (command.startsWith('plugin:window|')) {
      globalThis.titlebarCommands.push(command);
      return Promise.resolve();
     }
     if (command === 'read_wallpaper_catalog') return pending({local: true});
     if (command === 'import_wallpaper_catalog') {
      return Promise.resolve({id: ('a' + args.id).padEnd(32, '0'), mime: 'video/mp4', source: 'desktop'});
     }
     if (command === 'workshop_downloader_status') return Promise.resolve(fallback ? 'missing' : 'ready');
     if (command === 'open_steam_workshop_item' && fallback) {
      window.dispatchEvent(new Event('blur'));
      return Promise.resolve();
     }
     if (command === 'download_workshop_item') {
      return new Promise((_resolve, reject) => {
       rejectTransfer = reject;
       globalThis.completeWorkshopTransfer = _resolve;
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
  }, fallback);
  await page.goto(origin + '/catalog-stability-fixture');
  await page.evaluate(async () => {
   await import('/src/app/styles/index.css');
   const loaded = await import('/node_modules/.vite/deps/react.js');
   const react = loaded.default ?? loaded;
   const dom = await import('/node_modules/.vite/deps/react-dom_client.js');
   const {createRoot} = dom.default ?? dom;
   const {WallpaperCatalogPicker} = await import('/src/entities/wallpaper/ui/wallpaper-catalog-picker.tsx');
   const {TitleBar} = await import('/src/shared/layouts/TitleBar/TitleBar.tsx');
   const h = react.createElement;
   createRoot(document.querySelector('#fixture')).render(
    h(TitleBar, {
     inTauri: true,
     isMaximized: true,
     canGoBack: false,
     canGoForward: false,
     onBack: () => {},
     onForward: () => {},
     theme: 'dark',
     onToggleTheme: () => {},
     glass: true,
     wallpaperCatalog: h(WallpaperCatalogPicker, {scope: 'app', group: false, disabled: false, iconOnly: true})
    })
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
  const titlebar = page.locator('[data-native-title-bar]');
  const commandLog = () => page.evaluate(() => globalThis.titlebarCommands);
  const titleRect = await titlebar.boundingBox();

  const coords = await (async () => {
   await page.getByRole('button', {name: 'Открыть каталог обоев'}).click();
   await catalog.waitFor();
   return catalog.boundingBox();
  })();
  async function stable() {
   const rect = await catalog.boundingBox();
   closeTo(rect.height, coords.height);
   closeTo(rect.y, coords.y);
   assert(rect.y >= titleRect.y + titleRect.height && rect.y + rect.height <= viewport.height);
  }

  await waitCall(0);
  assert.deepEqual(await call(0, 'args'), {local: true});
  assert.equal(await absence.count(), 0, 'pending local read is not empty');
  await call(0, {folder: 'synthetic', items: [], limited: false, external: false});
  await absence.waitFor();
  await stable();
  await catalog
   .locator('header')
   .first()
   .dblclick({position: {x: 97, y: 8}});
  assert.deepEqual(await commandLog(), [], 'catalog portal must never start titlebar drag or restore the window');
  await catalog.getByRole('button', {name: 'Перейти в каталог'}).press('Enter');
  assert.equal(await workshop.getAttribute('aria-selected'), 'true');
  assert(await workshop.evaluate(tab => document.activeElement === tab));
  await skeleton.first().waitFor();
  const toolbar = catalog.locator('[data-slot=workshop-toolbar]');
  const grid = catalog.locator('[data-workshop-grid]');
  const effective = () => grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
  assert.equal(await grid.getAttribute('data-workshop-grid'), '4');
  assert.equal(await skeleton.count(), 8);
  const columns = toolbar.getByRole('button', {name: 'Колонки каталога'});
  await columns.press('ArrowDown');
  await page.getByRole('menuitemradio', {name: '3 колонки'}).press('Enter');
  assert.equal(await grid.getAttribute('data-workshop-grid'), '3');
  assert.equal(await skeleton.count(), 6);
  const threeColumns = await effective();
  await columns.click();
  await page.getByRole('menuitemradio', {name: '4 колонки'}).click();
  assert.equal(await grid.getAttribute('data-workshop-grid'), '4');
  assert.equal(await skeleton.count(), 8);
  const fourColumns = await effective();
  assert.equal(threeColumns, 3);
  assert.equal(fourColumns, viewport.width === 720 ? 3 : 4);
  assert.equal(await skeleton.first().evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.equal(await catalog.getByRole('listitem').count(), 0, 'skeleton is hidden from the accessibility tree');
  await stable();

  await waitCall(1);
  assert.equal((await call(1, 'args')).status_only, true);
  await call(1, {configured: true, catalogFilters: true, items: []});
  await waitCall(2);
  assert.equal((await call(2, 'args')).status_only, undefined);
  const first = Array.from({length: 24}, (_, index) => remote(String(1100 + index), 'Результат ' + index));
  first[0].publishedFileBytes = 208377344;
  first[1].publishedFileBytes = 0;
  await call(2, {configured: true, items: first, nextCursor: 'page-2'});
  const firstCard = catalog.getByText('Результат 0', {exact: true});
  await firstCard.waitFor();
  const badgeSize = catalog.locator('[data-slot=workshop-published-size]');
  assert.equal(await badgeSize.count(), 1);
  assert.match(await badgeSize.innerText(), /198,72 МиБ/);
  const known = await catalog.getByRole('listitem').filter({hasText: 'Результат 0'}).boundingBox();
  const unknown = await catalog
   .getByRole('listitem')
   .filter({has: page.getByText('Результат 1', {exact: true})})
   .boundingBox();
  closeTo(known.height, unknown.height);
  assert.equal(await skeleton.count(), 0);
  assert.equal(await effective(), fourColumns);
  await columns.click();
  await page.getByRole('menuitemradio', {name: '3 колонки'}).click();
  assert.equal(await effective(), threeColumns);
  await columns.click();
  await page.getByRole('menuitemradio', {name: '4 колонки'}).click();
  const toolbarBounds = await toolbar.boundingBox();
  const dialogHeader = await catalog.locator('header').boundingBox();
  const scrollBody = catalog.locator('[data-slot=workshop-catalog-scroll]');
  const scrollBounds = await scrollBody.boundingBox();
  closeTo(toolbarBounds.y, dialogHeader.y + dialogHeader.height);
  closeTo(scrollBounds.y, toolbarBounds.y + toolbarBounds.height);
  assert(await toolbar.evaluate(node => ['static', 'relative'].includes(getComputedStyle(node).position)));
  assert.equal(await toolbar.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert(
   await scrollBody.evaluate(node => node.previousElementSibling?.getAttribute('data-slot') === 'workshop-toolbar')
  );
  await scrollBody.evaluate(node => {
   node.scrollTop = node.scrollHeight;
  });
  assert(await scrollBody.evaluate(node => node.scrollTop > 200), 'fixture must actually scroll the catalog');
  closeTo((await toolbar.boundingBox()).y, toolbarBounds.y);
  assert(await toolbar.getByRole('button', {name: 'Тип обоев Steam'}).isVisible());
  assert(await toolbar.getByRole('button', {name: 'Открыть поиск обоев'}).isVisible());
  await toolbar.getByRole('button', {name: 'Тип обоев Steam'}).click();
  await page.getByRole('menuitemradio', {name: 'Все типы', exact: true}).click();
  assert.equal(await page.getByRole('menu').count(), 0, 'real filter option remains clickable at scroll end');
  closeTo((await toolbar.boundingBox()).y, toolbarBounds.y);
  await scrollBody.evaluate(node => {
   node.scrollTop = 0;
  });
  await stable();

  if (fallback) {
   await catalog
    .getByRole('listitem')
    .filter({hasText: 'Результат 0'})
    .getByRole('link', {name: 'Скачать через Steam'})
    .press('Enter');
   await catalog.getByText('В Steam нажми', {exact: false}).waitFor();
   await catalog.getByRole('tab', {name: 'Установленные'}).click();
   await waitCall(3);
   // Installed's full scan is still in flight when the Steam watcher finds the download.
   await page.evaluate(() => window.dispatchEvent(new Event('focus')));
   await waitCall(4);
   const item = {id: '1100', title: 'Результат 0', kind: 'video', tags: [], importKind: 'video'};
   await call(4, {folder: 'synthetic', items: [item], limited: false, external: false});
   const installedSteam = catalog.getByRole('button', {name: 'Установить: Результат 0'});
   await installedSteam.waitFor();
   await call(3, {folder: 'synthetic', items: [], limited: false, external: false});
   assert(await installedSteam.isVisible(), 'older full scan cannot erase observed Steam download');
   await catalog.getByRole('button', {name: 'Проверить загрузки'}).click();
   await waitCall(5);
   await call(5, {error: 'Синтетическая ошибка каталога'});
   const failure = catalog.getByRole('alert');
   await failure.waitFor();
   await new Promise(resolve => setTimeout(resolve, 750));
   await page.evaluate(() => window.dispatchEvent(new Event('focus')));
   await waitCall(6);
   await call(6, {folder: 'synthetic', items: [item], limited: false, external: false});
   await failure.waitFor({state: 'hidden'});
   assert(await installedSteam.isVisible());
   assert.equal(await workshop.getAttribute('aria-selected'), 'false');
   await installedSteam.click();
   await page.waitForFunction(() => localStorage.getItem('sombra.wallpaper.v1.app')?.includes('a1100'));
   assert(await catalog.isVisible(), 'applying from Installed must keep catalog open');
   await catalog.getByRole('button', {name: 'Закрыть каталог'}).click();
   await catalog.waitFor({state: 'hidden'});
   const reopen = page.getByRole('button', {name: 'Открыть каталог обоев'});
   await reopen.click();
   await waitCall(7);
   assert(
    await catalog.getByText(first[0].title, {exact: true}).isVisible(),
    'reopen shows remembered Installed before native refresh returns'
   );
   assert.equal(
    await installedSteam.count(),
    0,
    'a warm projection cannot run an ID-only native Apply before confirmation'
   );
   await page.evaluate(() => window.dispatchEvent(new Event('authchange')));
   await waitCall(8);
   await installedSteam.waitFor({state: 'detached'});
   await call(7, {folder: 'synthetic', items: [item], limited: false, external: false});
   assert.equal(await installedSteam.count(), 0, 'old account scan cannot return after auth change');
   const local = Array.from({length: 18}, (_, index) => ({
    ...item,
    id: String(1500 + index),
    title: 'Установленный ' + index,
    addedAt: 100 + index
   }));
   await call(8, {folder: 'synthetic', items: local, limited: false, external: false});
   await catalog.getByText('Установленный 15', {exact: true}).waitFor();
   assert.equal(await catalog.getByRole('listitem').count(), 12);
   assert.match(await catalog.getByRole('listitem').first().innerText(), /Установленный 17/);
   await catalog.getByRole('button', {name: 'Дальше'}).click();
   await catalog.getByText('Установленный 5', {exact: true}).waitFor();
   assert.equal(await catalog.getByRole('listitem').count(), 6);

   await workshop.click();
   await waitCall(9);
   await call(9, {configured: true, catalogFilters: true, items: []});
   await waitCall(10);
   await call(10, {configured: true, items: first, nextCursor: 'page-2'});
   await firstCard.waitFor();
   await catalog.getByRole('button', {name: 'Закрыть каталог'}).click();
   await catalog.waitFor({state: 'hidden'});
   await reopen.click();
   await waitCall(11);
   await call(11, {folder: 'synthetic', items: local, limited: false, external: false});
   await workshop.click();
   await waitCall(12);
   await firstCard.waitFor();
   assert.equal(await skeleton.count(), 0, 'remote warm reopen does not replace good cards with placeholders');
   assert.equal(
    await catalog.getByRole('button', {name: 'Показать ещё'}).count(),
    0,
    'stale cached cursor is not used'
   );
   await call(12, {configured: true, catalogFilters: true, items: []});
   await waitCall(13);
   await call(13, {configured: true, items: [], nextCursor: null});
   await catalog.getByText('Ничего не найдено.').waitFor();
   console.log('PASS warm installed/Workshop reopen, account isolation, authoritative refresh and 12 Installed only');
   if (!attachedPage) await page.close();
   continue;
  }

  await catalog.getByRole('button', {name: 'Показать ещё'}).click();
  assert(await firstCard.isVisible());
  assert.equal(await skeleton.count(), 0);
  await waitCall(3);
  assert.equal((await call(3, 'args')).cursor, 'page-2');
  await call(3, {configured: true, items: [remote('1200', 'Вторая страница')]});
  await catalog.getByText('Вторая страница').waitFor();
  assert(await firstCard.isVisible());
  await stable();

  const filter = catalog.getByRole('button', {name: 'Тип обоев Steam'});
  await filter.click();
  await page.getByRole('menuitemradio', {name: 'Сцены', exact: true}).click();
  assert.equal(await filter.innerText(), 'Сцены');
  assert.deepEqual(await commandLog(), [], 'option clicks must not reach native drag');
  assert(await firstCard.isVisible());
  assert.equal(await skeleton.count(), 0);
  await waitCall(4);
  assert.equal((await call(4, 'args')).kind, 'scene');
  await call(4, {configured: true, items: []});
  await catalog.getByText('Ничего не найдено.').waitFor();
  assert.equal(await firstCard.count(), 0);
  assert.equal(await skeleton.count(), 0);
  await stable();

  const showSearch = toolbar.getByRole('button', {name: 'Открыть поиск обоев'});
  const search = catalog.getByRole('searchbox', {name: 'Поиск в Steam Workshop'});
  assert.equal(await search.count(), 0);
  await showSearch.press('Enter');
  assert(await search.evaluate(node => node === document.activeElement));
  assert.equal(await toolbar.getByRole('button', {name: 'Найти', exact: true}).count(), 0);
  const inputRect = await search.boundingBox();
  const searchIcon = await toolbar.getByRole('button', {name: 'Скрыть поиск обоев'}).boundingBox();
  assert(inputRect.width >= 70 && inputRect.x + inputRect.width <= searchIcon.x);
  closeTo(inputRect.y + inputRect.height / 2, searchIcon.y + searchIcon.height / 2);
  await search.fill('ошибка');
  await search.press('Escape');
  assert.equal(await search.count(), 0);
  assert(await catalog.isVisible());
  assert(await showSearch.evaluate(node => node === document.activeElement));
  await showSearch.click();
  assert.equal(await search.inputValue(), 'ошибка');
  await search.press('Enter');
  await waitCall(5);
  await call(5, {error: 'Синтетическая ошибка поиска'});
  await catalog.getByRole('alert').waitFor();
  assert.equal(await catalog.getByText('Ничего не найдено.').count(), 0);
  assert.equal(await skeleton.count(), 0);
  await stable();

  await search.fill('промежуточный');
  await search.fill('загрузка');
  await waitCall(6);
  assert.equal((await call(6, 'args')).query, 'загрузка');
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
  assert(qrRect.y >= titleRect.y + titleRect.height && qrRect.y + qrRect.height <= viewport.height);
  await page.mouse.click(Math.round(titleRect.width / 2), 14);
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
  await page.mouse.click(Math.round(titleRect.width / 2), 14);
  await stable();
  const nativeDragCount = (await commandLog()).filter(command => command.endsWith('|start_dragging')).length;
  assert(nativeDragCount >= 1, 'real titlebar must remain draggable');
  const before = (await commandLog()).filter(command => command.endsWith('|toggle_maximize')).length;
  await titlebar.dblclick({position: {x: titleRect.width / 2, y: 14}});
  assert.equal((await commandLog()).filter(command => command.endsWith('|toggle_maximize')).length, before + 1);
  await stable();

  await card.getByRole('button', {name: 'Повторить загрузку: Проверка QR'}).click();
  await progress.waitFor();
  await catalog.getByRole('tab', {name: 'Установленные'}).click();
  await waitCall(7);
  const completed = {id: '1300', title: 'Проверка QR', kind: 'video', tags: [], importKind: 'video', managed: true};
  await page.evaluate(item => globalThis.completeWorkshopTransfer(item), completed);
  const installed = catalog.getByRole('button', {name: 'Установить: Проверка QR'});
  const completedTitle = catalog.getByText(completed.title, {exact: true});
  await completedTitle.waitFor();
  assert.equal(await installed.count(), 0, 'completed label shows while awaiting authoritative native scan');
  await waitCall(8);
  await call(7, {folder: 'synthetic', items: [], limited: false, external: false});
  assert(await completedTitle.isVisible(), 'late empty scan cannot erase completion');
  await call(8, {folder: 'synthetic', items: [completed], limited: false, external: false});
  await installed.waitFor();
  const localFilter = catalog.getByRole('button', {name: 'Тип обоев', exact: true});
  await localFilter.click();
  await page.getByRole('menuitemradio', {name: 'Сцены', exact: true}).click();
  assert.equal(await localFilter.innerText(), 'Сцены');
  await catalog.getByText('Ничего не найдено.').waitFor();
  await page.getByRole('menu').waitFor({state: 'hidden'});
  await localFilter.click();
  await page.getByRole('menuitemradio', {name: 'Все типы', exact: true}).click();
  assert.equal(await localFilter.innerText(), 'Все типы');
  await installed.waitFor();
  await catalog.getByRole('tab', {name: 'Избранное'}).click();
  const favoriteFilter = catalog.getByRole('button', {name: 'Тип обоев', exact: true});
  await favoriteFilter.click();
  await page.getByRole('menuitemradio', {name: 'Сцены', exact: true}).click();
  assert.equal(await favoriteFilter.innerText(), 'Сцены');
  await catalog.getByText('Пока нет избранных обоев.').waitFor();
  await workshop.click();
  await waitCall(9);
  await call(9, {configured: true, catalogFilters: true, items: []});
  await waitCall(10);
  await call(10, {configured: true, items: [remote('1300', 'Проверка QR')]});
  const applyWorkshop = catalog.getByRole('button', {name: 'Установить: Проверка QR'});
  await applyWorkshop.click();
  await page.waitForFunction(() => localStorage.getItem('sombra.wallpaper.v1.app')?.includes('a1300'));
  assert(await catalog.isVisible(), 'applying from Workshop must keep catalog open');
  assert.equal(await catalog.getByText('Скачано. Фон не изменён.').count(), 0);
  const sort = catalog.getByRole('button', {name: 'Сортировка Steam'});
  await sort.click();
  await page.getByRole('menuitemradio', {name: 'В тренде', exact: true}).click();
  assert.equal(await sort.innerText(), 'В тренде');
  await waitCall(11);
  assert.equal((await call(11, 'args')).sort, 'trending');
  await call(11, {configured: true, items: []});
  await columns.click();
  await page.getByRole('menuitemradio', {name: '3 колонки'}).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.catalog.columns.v1')), '3');
  await catalog.getByRole('button', {name: 'Закрыть каталог'}).click();
  await catalog.waitFor({state: 'hidden'});
  await page.getByRole('button', {name: 'Открыть каталог обоев'}).click();
  await waitCall(12);
  await call(12, {
   folder: 'synthetic',
   items: [{...remote('1500', 'Локальный фон'), importKind: 'video'}],
   limited: false,
   external: false
  });
  await catalog.getByText('Локальный фон').waitFor();
  assert.equal(await grid.getAttribute('data-workshop-grid'), '3', 'explicit preference survives reopening');
  if (viewport.width === 720) {
   await page.setViewportSize({width: 430, height: 520});
   await showSearch.click();
   const local = toolbar.getByRole('searchbox', {name: 'Поиск обоев'});
   const input = await local.boundingBox();
   const icon = await toolbar.getByRole('button', {name: 'Скрыть поиск обоев'}).boundingBox();
   assert(input.width >= 60 && input.x + input.width <= icon.x, 'compact inline search must be usable');
   closeTo(input.y + input.height / 2, icon.y + icon.height / 2);
   await local.fill('локальный');
   await local.press('Enter');
   assert(await catalog.getByText('Локальный фон').isVisible());
   await local.press('Escape');
   assert(await showSearch.evaluate(node => node === document.activeElement));

   await workshop.click();
   await waitCall(13);
   await showSearch.click();
   await search.fill('черновик без запроса');
   await catalog.getByRole('tab', {name: 'Избранное'}).click();
   await workshop.click();
   await waitCall(14);
   assert.equal(await search.inputValue(), 'черновик без запроса', 'switching tabs preserves the online draft');
   await page.evaluate(() => window.dispatchEvent(new Event('authchange')));
   await waitCall(15);
   assert.equal((await call(15, 'args')).local, true, 'new account re-opens neutral Installed');
   await call(15, {
    folder: 'synthetic',
    items: [{...remote('1500', 'New account'), importKind: 'video'}],
    limited: false,
    external: false
   });
   await workshop.click();
   await waitCall(16);
   await showSearch.waitFor();
   await showSearch.click();
   assert.equal(await search.inputValue(), '', 'an account change clears the old search draft');
   await call(16, {configured: true, catalogFilters: true, items: []});
   await waitCall(17);
   assert.equal((await call(17, 'args')).query, '');
   await call(17, {configured: true, items: []});
   await search.fill('не отправлять после закрытия');
   await catalog.getByRole('button', {name: 'Закрыть каталог'}).click();
   await catalog.waitFor({state: 'hidden'});
   await page.waitForTimeout(2450);
   assert.equal(await page.evaluate(() => globalThis.catalogCalls.length), 18);
  }
  console.log(
   'PASS',
   viewport,
   'separate toolbar/scroll viewport, search focus and retained draft, preserved 3/4 columns and matching skeleton/card breakpoints, stable taller dialog, progress/cancel and nested QR/titlebar'
  );
  if (!attachedPage) await page.close();
 }
} finally {
 await browser.close();
}
