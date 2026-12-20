/* global document, window, dispatchEvent, KeyboardEvent */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1497';
const fixture =
 '<!doctype html><meta charset="utf-8"><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script>';
const browser = await chromium.launch({
 executablePath: process.env.CHROME_PATH,
 headless: true,
 args: ['--no-sandbox']
});
try {
 const page = await browser.newPage({viewport: {width: 720, height: 680}, reducedMotion: 'no-preference'});
 await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/rotation-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
  return route.continue();
 });
 await page.addInitScript(() => {
  const timers = new Map();
  let nextTimer = 0;
  let delayOffset = 0;
  const time = performance.now.bind(performance);
  performance.now = () => time() + delayOffset;
  const set = window.setTimeout.bind(window);
  const clear = window.clearTimeout.bind(window);
  window.setTimeout = (fn, delay, ...args) => {
   if (![300_000, 600_000, 1_800_000].includes(delay)) return set(fn, delay, ...args);
   const id = --nextTimer;
   timers.set(id, {fn, delay, args});
   return id;
  };
  window.clearTimeout = id => {
   if (!timers.delete(id)) clear(id);
  };
  globalThis.rotationDelays = () => [...timers.values()].map(({delay}) => delay);
  globalThis.tickRotation = () => {
   const [id, timer] = timers.entries().next().value ?? [];
   if (!timer) return false;
   timers.delete(id);
   delayOffset += timer.delay;
   timer.fn(...timer.args);
   return true;
  };
  const entry = (id, title) => ({
   id,
   title,
   kind: 'image',
   importKind: 'image',
   previewMime: 'image/png',
   rotationKey: id.repeat(64),
   tags: []
  });
  window.confirm = () => {
   throw new Error('Unexpected native confirm');
  };
  globalThis.rotationRows = [
   entry('1', 'Первый'),
   entry('2', 'Второй'),
   entry('3', 'Третий'),
   {
    id: '4',
    title: 'Только превью',
    kind: 'scene',
    importKind: 'preview',
    tags: []
   }
  ];
  globalThis.rotationCalls = [];
  const save = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = function (key, value) {
   if (key === 'sombra.wallpaper.v1.app' && globalThis.rejectRotationStore) {
    globalThis.rejectRotationStore = false;
    globalThis.rejectedRotationAsset = JSON.parse(value).asset.id;
    throw new Error('Synthetic wallpaper persistence failure');
   }
   return save.call(this, key, value);
  };
  localStorage.setItem('sombra-accent', '#41526a');
  globalThis.isTauri = true;
  let nextCallback = 0;
  let idSerial = 0;
  const image = () => {
   const canvas = document.createElement('canvas');
   const context = canvas.getContext('2d');
   context.fillStyle = '#164779';
   context.fillRect(0, 0, canvas.width, canvas.height);
   return Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0)).buffer;
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
  window.__TAURI_INTERNALS__ = {
   transformCallback: () => ++nextCallback,
   unregisterCallback: () => {},
   metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main', windowLabel: 'main'}},
   async invoke(name, args) {
    globalThis.rotationCalls.push([name, args]);
    if (name === 'read_wallpaper_catalog') return {folder: 'synthetic', items: globalThis.rotationRows};
    if (name === 'import_wallpaper_file') return null;
    if (name === 'read_wallpaper' && args.id === globalThis.corruptCandidate)
     return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer;
    if (['read_wallpaper', 'read_bundled_wallpaper', 'preview_wallpaper_catalog'].includes(name)) return image();
    if (name === 'plugin:window|is_minimized') return false;
    if (name === 'plugin:event|listen') return ++nextCallback;
    if (name.startsWith('plugin:') || name === 'remove_wallpaper') return;
    if (name === 'import_wallpaper_catalog') {
     const next = globalThis.rotationRows.find(item => item.id === args.id);
     if (
      !next?.rotationKey ||
      (args.expectedRotationKey && next.rotationKey !== args.expectedRotationKey) ||
      args.poster
     )
      throw new Error('Unbound source or a poster was requested');
     const asset = {
      id: (args.id + (++idSerial).toString(16)).padEnd(32, '0'),
      mime: 'image/png',
      source: 'desktop',
      workshopId: args.id,
      rotationKey: args.expectedRotationKey,
      accent: {1: '#0058d0', 2: '#ca4f20', 3: '#16854c'}[args.id]
     };
     if (globalThis.corruptNextImport) {
      globalThis.corruptNextImport = false;
      globalThis.corruptCandidate = asset.id;
     }
     if (globalThis.deferNextRotation) {
      globalThis.deferNextRotation = false;
      return new Promise(resolve => {
       globalThis.releaseImport = () => {
        resolve(asset);
        return asset.id;
       };
      });
     }
     if (globalThis.failNextRotation) {
      globalThis.failNextRotation = false;
      throw new Error('Synthetic corrupt source');
     }
     return asset;
    }
    throw new Error('Unexpected mocked IPC: ' + name);
   }
  };
 });
 const boot = async (profile = 'profile-A') => {
  await page.goto(origin + '/rotation-fixture');
  await page.evaluate(async profile => {
   await import('/src/app/styles/index.css');
   const r = await import('/node_modules/.vite/deps/react.js');
   const {createElement: h} = r.default ?? r;
   const dom = await import('/node_modules/.vite/deps/react-dom_client.js');
   const {createRoot} = dom.default ?? dom;
   const {AppBackground} = await import('/src/app/providers/ThemeProvider/ui/AppBackground.tsx');
   const {ThemeProvider} = await import('/src/app/providers/ThemeProvider/ui/ThemeProvider.tsx');
   const {LegacyBackgroundContext} = await import('/src/app/providers/ThemeProvider/lib/legacy-background-context.ts');
   const {QuickActions} = await import('/src/pages/chat/ui/quick-actions.tsx');
   const {ShortcutSettings} = await import('/src/pages/chat/ui/shortcut-settings.tsx');
   const {WallpaperSettings, enterGroupWallpaper} = await import('/src/entities/wallpaper/index.ts');
   const {setWallpaper} = await import('/src/entities/wallpaper/model/wallpaper.ts');
   const {setWallpaperAccentEnabled, adaptWallpaperAccent} =
    await import('/src/app/providers/ThemeProvider/lib/wallpaper-accent.ts');
   globalThis.fixtureAccent = enabled => setWallpaperAccentEnabled(profile, enabled);
   globalThis.expectedAccent = input =>
    adaptWallpaperAccent(input, document.documentElement.classList.contains('dark') ? 'dark' : 'light');
   const {invalidateLocalCatalog} = await import('/src/entities/wallpaper/model/workshop-catalog-cache.ts');
   globalThis.rotationCatalogChanged = invalidateLocalCatalog;
   const {prepareRotationOverride, setRotationConfig, currentRotationConfig} =
    await import('/src/entities/wallpaper/model/rotation-store.ts');
   globalThis.rotationConsentSurvivesConfigABA = async () => {
    const other = 'consent-revision-fixture';
    const config = {enabled: true, entries: [], interval: 5, mode: 'cycle'};
    setRotationConfig(other, config);
    const oldConsent = await prepareRotationOverride(other, async () => true);
    setRotationConfig(other, {...config, enabled: false});
    setRotationConfig(other, config);
    oldConsent?.stop();
    return JSON.parse(currentRotationConfig(other)).enabled;
   };
   const root = createRoot(document.querySelector('#fixture'));
   globalThis.rotationExternal = () =>
    setWallpaper(
     'app',
     {
      mode: 'custom',
      asset: {
       id: 'c'.repeat(32),
       mime: 'image/png',
       source: 'desktop',
       rotationKey: globalThis.rotationRows.find(item => item.id === '2').rotationKey,
       accent: '#ca4f20'
      }
     },
     profile
    );
   globalThis.rotationManual = () =>
    setWallpaper(
     'app',
     {
      mode: 'custom',
      asset: {
       id: 'e'.repeat(32),
       mime: 'image/png',
       source: 'desktop',
       workshopId: '9',
       accent: '#a73b9c'
      }
     },
     profile
    );
   globalThis.rotationGroup = async enabled => {
    if (!enabled) {
     enterGroupWallpaper();
     return;
    }
    await setWallpaper('group-fixture', {
     mode: 'custom',
     asset: {id: 'f'.repeat(32), mime: 'image/png', source: 'desktop'}
    });
    enterGroupWallpaper({group: 'fixture', account: profile, scope: 'group-fixture'});
   };
   root.render(
    h(
     ThemeProvider,
     null,
     h(
      LegacyBackgroundContext.Provider,
      {
       value: {backgroundBusy: false, removeBackground: async () => {}}
      },
      h(AppBackground, {rotationProfile: profile}),
      h(QuickActions, {chat: {state: {}}, call: {}, nav: {}, panels: {}}),
      h(ShortcutSettings),
      h('input', {'aria-label': 'Тестовое поле ввода'}),

      h(WallpaperSettings, {scope: 'app', signInScope: profile, showCatalog: true, showRotation: true}),
      h(WallpaperSettings, {scope: 'group-widget', group: true, signInScope: profile, showRotation: true})
     )
    )
   );
  }, profile);
 };
 const check = title => page.getByRole('checkbox', {name: title, exact: true});
 const enabled = page.getByRole('switch', {name: 'Менять обои автоматически'});
 const awaitTimer = async delay =>
  page.waitForFunction(delay => globalThis.rotationDelays().join() === String(delay), delay);
 const picked = id =>
  page.waitForFunction(id => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app'))?.asset?.workshopId === id, id);
 const themeAccent = hex =>
  page.waitForFunction(
   hex =>
    document.documentElement.style.getPropertyValue('--sombra-accent-color') ===
    (hex === '#41526a' ? hex : globalThis.expectedAccent(hex)),
   hex
  );
 const tick = async () => assert(await page.evaluate(() => globalThis.tickRotation()));
 const choose = page.getByRole('button', {name: 'Установить список'});
 const picker = page.getByRole('dialog', {name: 'Обои для очереди'});
 await boot();
 assert(await enabled.isDisabled());
 assert(await page.evaluate(() => globalThis.rotationConsentSurvivesConfigABA()));
 const widget = page.getByRole('region', {name: 'Текущий фон', exact: true});
 assert.equal(await widget.getByRole('switch', {name: 'Менять обои автоматически'}).count(), 1);
 assert.equal(await page.getByRole('region', {name: 'Текущий фон группы'}).getByRole('switch').count(), 0);
 await choose.press('Enter');
 await check('Второй').waitFor();
 await picker.locator('img').first().waitFor();
 assert.equal(await check('Только превью').count(), 0);
 await check('Второй').press('Space');
 await page.keyboard.press('Escape');
 await picker.waitFor({state: 'hidden'});
 await page.waitForFunction(node => document.activeElement === node, await choose.elementHandle());
 await choose.click();
 assert.equal(await check('Второй').getAttribute('aria-checked'), 'false', 'Escape discards the draft');
 await check('Второй').press('Space');
 await page.evaluate(() => globalThis.rotationCatalogChanged());
 await picker.waitFor({state: 'hidden'});
 await choose.click();
 await check('Второй').waitFor();
 assert.equal(
  await check('Второй').getAttribute('aria-checked'),
  'false',
  'Catalog revision discards the old draft without saving'
 );
 await check('Второй').press('Space');
 const firstCard = picker.getByRole('listitem').filter({has: check('Первый')});
 const firstBounds = await firstCard.boundingBox();
 assert(firstBounds);
 await page.mouse.click(firstBounds.x + firstBounds.width / 2, firstBounds.y + firstBounds.height / 2);
 assert.equal(await check('Первый').getAttribute('aria-checked'), 'true', 'Poster click selects once');
 await page.mouse.click(firstBounds.x + 12, firstBounds.y + firstBounds.height - 8);
 assert.equal(await check('Первый').getAttribute('aria-checked'), 'false', 'Title click unselects once');
 await page.mouse.click(firstBounds.x + 3, firstBounds.y + 3);
 assert.equal(await check('Первый').getAttribute('aria-checked'), 'true', 'Card edge click selects once');
 await check('Третий').click();
 assert.equal(await check('Третий').getAttribute('aria-checked'), 'true', 'Direct checkbox click selects once');
 await picker.getByText('Выбрано: 3').waitFor();
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app')), null);
 assert.equal(
  await page.evaluate(() => globalThis.rotationCalls.some(([name]) => name === 'import_wallpaper_catalog')),
  false
 );
 await picker.getByRole('button', {name: 'Готово'}).click();
 await picker.waitFor({state: 'hidden'});
 await page.getByRole('button', {name: '5 мин', exact: true}).click();
 await enabled.click();
 await picked('2');
 await awaitTimer(300_000);
 const previous = page.getByRole('button', {name: /^Предыдущие обои,/});
 const next = page.getByRole('button', {name: /^Следующие обои,/});
 await previous.click();
 await page.keyboard.press('Alt+Shift+ArrowLeft');
 await next.click();
 await page.keyboard.press('Alt+Shift+ArrowLeft');
 await page.getByText('Уже используется для действия «Предыдущие обои»').waitFor();
 await page.keyboard.press('Alt+Shift+ArrowRight');
 await page.getByRole('textbox', {name: 'Тестовое поле ввода'}).focus();
 await page.keyboard.press('Alt+Shift+ArrowLeft');
 await picked('2');
 await previous.focus();
 const ignored = await page.evaluate(() =>
  dispatchEvent(
   new KeyboardEvent('keydown', {code: 'ArrowLeft', altKey: true, shiftKey: true, repeat: true, cancelable: true})
  )
 );
 assert.equal(ignored, true, 'Key repeat is not consumed');

 await page.keyboard.press('Alt+Shift+ArrowLeft');
 await picked('3');
 await page.keyboard.press('Alt+Shift+ArrowRight');
 await picked('2');
 await awaitTimer(300_000);

 await enabled.click();
 const disabled = await page.evaluate(() =>
  dispatchEvent(new KeyboardEvent('keydown', {code: 'ArrowLeft', altKey: true, shiftKey: true, cancelable: true}))
 );
 assert.equal(disabled, true, 'Disabled queue leaves the shortcut alone');
 await page.evaluate(() => globalThis.rotationExternal());
 await enabled.click();
 await awaitTimer(300_000);
 assert.equal(
  await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app'))?.asset?.id),
  'c'.repeat(32),
  'Exact external copy without Workshop ID stays visible when enabled'
 );
 await themeAccent('#41526a');
 await page.evaluate(() => globalThis.fixtureAccent(true));
 await themeAccent('#ca4f20');
 await awaitTimer(300_000);
 await tick();
 await picked('1');
 await widget.getByText('Первый · Очередь включена').waitFor();
 await themeAccent('#0058d0');
 await awaitTimer(300_000);
 await page.evaluate(() => {
  globalThis.failNextRotation = true;
 });
 await tick();
 await page.getByText('Этот фон не открылся. Текущий фон оставлен.').waitFor();
 await picked('1');
 await awaitTimer(300_000);
 // Persistence failure is not a commit; clean exactly this unpresented import once.
 await page.evaluate(() => {
  globalThis.rejectRotationStore = true;
 });
 await tick();
 const rejected = await page.waitForFunction(() => globalThis.rejectedRotationAsset);
 const failedAsset = await rejected.jsonValue();
 await page.waitForFunction(
  id => globalThis.rotationCalls.filter(([name, args]) => name === 'remove_wallpaper' && args.id === id).length === 1,
  failedAsset
 );
 await picked('1');
 await awaitTimer(300_000);
 await page.evaluate(() => {
  globalThis.deferNextRotation = true;
 });
 await tick();
 await page.waitForFunction(() => !!globalThis.releaseImport);
 await page.evaluate(() => globalThis.rotationManual());
 await picked('9');
 const temp = await page.evaluate(() => globalThis.releaseImport());
 await page.waitForFunction(
  id => globalThis.rotationCalls.some(([name, args]) => name === 'remove_wallpaper' && args.id === id),
  temp
 );
 await picked('9');
 await themeAccent('#a73b9c');
 await page.evaluate(() => globalThis.rotationGroup(true));
 await page.waitForFunction(() => globalThis.rotationDelays().length === 0);
 await themeAccent('#41526a');
 await page.evaluate(() => globalThis.rotationGroup(false));
 await themeAccent('#a73b9c');
 await awaitTimer(300_000);
 await page.emulateMedia({reducedMotion: 'reduce'});
 await page.waitForFunction(() => globalThis.rotationDelays().length === 0);
 await page.emulateMedia({reducedMotion: 'no-preference'});
 await awaitTimer(300_000);
 await page.evaluate(() => {
  globalThis.rotationRows = globalThis.rotationRows.filter(item => item.id !== '1');
  globalThis.rotationRows.find(item => item.id === '2').rotationKey = '9'.repeat(64);
 });
 const calls = await page.evaluate(() => globalThis.rotationCalls.length);
 await tick();
 await awaitTimer(300_000);
 assert.equal(
  await page.evaluate(
   calls => globalThis.rotationCalls.slice(calls).filter(([name]) => name === 'import_wallpaper_catalog').length,
   calls
  ),
  0
 );
 await page.getByRole('button', {name: 'Случайно'}).click();
 await page.getByRole('button', {name: '30 мин', exact: true}).click();
 await boot();
 await choose.click();
 await check('Второй').waitFor();
 assert.equal(await check('Второй').getAttribute('aria-checked'), 'true');
 await picker.getByRole('button', {name: 'Отмена'}).click();
 assert.equal(await page.getByRole('button', {name: 'Случайно'}).getAttribute('aria-pressed'), 'true');
 await awaitTimer(1_800_000);
 await page.evaluate(() => globalThis.fixtureAccent(false));
 await themeAccent('#41526a');
 await widget.getByText(/Очередь включена/).waitFor();
 await widget.locator('img').first().waitFor();
 await widget.getByRole('button', {name: 'Заменить обои'}).click();
 assert.equal(await enabled.getAttribute('aria-checked'), 'true', 'Canceling a file picker retains the queue');
 await widget.getByRole('button', {name: 'Выбрать фон'}).click();
 const catalog = page.getByRole('dialog', {name: 'Каталог обоев'});
 const manual = catalog.getByRole('button', {name: 'Установить: Третий'});
 await manual.waitFor();
 assert.equal(
  await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.rotation.v1.profile-A')).enabled),
  true,
  'Browsing does not stop the queue'
 );
 const consent = page.getByRole('alertdialog', {name: 'Подтвердите действие'});
 await manual.click();
 await consent.getByText('Остановить очередь обоев и установить выбранный фон?').waitFor();
 await page.keyboard.press('Escape');
 await consent.waitFor({state: 'hidden'});
 assert.equal(
  await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.rotation.v1.profile-A')).enabled),
  true
 );
 await picked('9');
 await page.evaluate(() => {
  globalThis.failNextRotation = true;
 });
 await manual.click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await page.waitForFunction(() => globalThis.failNextRotation === false);
 await picked('9');
 assert.equal(
  await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.rotation.v1.profile-A')).enabled),
  true,
  'Failed apply retains queue'
 );
 await page.evaluate(() => {
  globalThis.corruptNextImport = true;
 });
 await manual.click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await page.waitForFunction(
  () =>
   globalThis.corruptCandidate &&
   globalThis.rotationCalls.some(
    ([name, args]) => name === 'remove_wallpaper' && args.id === globalThis.corruptCandidate
   )
 );
 await picked('9');
 assert.equal(
  await page.evaluate(() => JSON.parse(localStorage.getItem('sombra.wallpaper.rotation.v1.profile-A')).enabled),
  true,
  'Import with valid PNG signature but no decodable frame retains the queue and prior background'
 );
 await manual.click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await picked('3');
 await page.waitForFunction(
  () => JSON.parse(localStorage.getItem('sombra.wallpaper.rotation.v1.profile-A')).enabled === false
 );
 await page.getByRole('button', {name: 'Закрыть каталог'}).click();
 assert.equal(await widget.getByText(/Очередь включена/).count(), 0);
 await boot('profile-B');
 assert.equal(await previous.getAttribute('aria-label'), 'Предыдущие обои, Alt+Shift+ArrowLeft');
 assert.equal(await next.getAttribute('aria-label'), 'Следующие обои, Alt+Shift+ArrowRight');
 await themeAccent('#41526a');
 await choose.click();
 await check('Второй').waitFor();
 assert.equal(await check('Второй').getAttribute('aria-checked'), 'false');
 await picker.getByRole('button', {name: 'Отмена'}).click();
 assert.equal(await enabled.getAttribute('aria-checked'), 'false');
 assert.deepEqual(await page.evaluate(() => globalThis.rotationDelays()), []);
 console.log(
  'PASS desktop rotation UI, 5/30 minute schedule, order/reload, staged apply, failure/manual/group guards and no replaced copy or other profile action'
 );
} finally {
 await browser.close();
}
