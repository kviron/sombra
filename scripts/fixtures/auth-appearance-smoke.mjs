/* global document, indexedDB, window */
/*
 * Actual browser auth pages, synthetic users and mocked auth API only.
 * CHROME_PATH=/path/to/chromium PLAYWRIGHT_PATH=/path/to/playwright \
 * SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/auth-appearance-smoke.mjs
 * Set AUTH_SCREENSHOTS to an existing directory to save synthetic captures.
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const screenshotDir = process.env.AUTH_SCREENSHOTS;
const me = {id: 'appearance-user', username: 'test-user', name: 'Проверка', bio: ''};
const state = {
 me,
 users: [me],
 groups: [],
 dialogs: [],
 messages: [],
 friends: [],
 stickers: [],
 bots: [],
 features: {}
};
const browser = await chromium.launch({
 executablePath: process.env.CHROME_PATH,
 args: ['--no-sandbox'],
 headless: true
});
const builtIn = '[data-app-background="mesh"]';
const installedDefault = '[data-wallpaper-source="bundled"]';
const custom = '[data-app-background="custom"]:not([data-wallpaper-source="bundled"])';

async function configure(page) {
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  return api(route, request.postDataJSON()?.op);
 });
 page.setDefaultTimeout(7500);

 let loggedIn = false;
 function api(route, op) {
  switch (op) {
   case 'mail_auth_status':
    return route.fulfill({json: {data: {enabled: true}}});
   case 'me':
    return route.fulfill({json: loggedIn ? {data: {user: me}} : {error: 'AUTH_REQUIRED'}});
   case 'login':
    return route.fulfill({json: {error: 'Неверный пароль'}});
   case 'register':
    loggedIn = true;
    return route.fulfill({json: {data: {user: me}}});
   case 'state':
    return route.fulfill({json: {data: state}});
   default:
    return route.fulfill({json: {data: {}}});
  }
 }
}

async function assertGuest(page, name, theme, reduced, background = builtIn) {
 const panel = page.getByRole('region', {name, exact: true});
 await panel.waitFor();
 await page.locator(background).waitFor();
 assert.equal(await panel.evaluate(el => el.matches('.glass-raised.auth-surface')), true);
 assert.equal(await page.locator(background).count(), 1);
 assert.equal(await page.locator(custom).count(), 0);
 assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), theme === 'dark');
 const appearance = await panel.evaluate(el => {
  const {backgroundColor, backdropFilter} = globalThis.getComputedStyle(el);
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d');
  g.fillStyle = backgroundColor;
  g.fillRect(0, 0, 1, 1);
  return {alpha: g.getImageData(0, 0, 1, 1).data[3], backdropFilter};
 });
 if (reduced) {
  assert.equal(appearance.alpha, 255);
  assert.equal(appearance.backdropFilter, 'none');
  assert.equal(await page.locator(background + ' canvas').count(), 0);
 } else {
  assert.ok(appearance.alpha >= 80 && appearance.alpha < 255, 'panel must be translucent, not invisible or opaque');
  assert.match(appearance.backdropFilter, /blur/);
 }
}

async function takeShot(page, name) {
 if (screenshotDir) await page.screenshot({path: path.join(screenshotDir, name + '.png')});
}

try {
 for (const theme of ['light', 'dark']) {
  for (const reduced of [false, true]) {
   const page = await browser.newPage({
    viewport: reduced ? {width: 390, height: 610} : {width: 1300, height: 860},
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    colorScheme: theme
   });
   if (reduced) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', {
     features: [
      {name: 'prefers-reduced-transparency', value: 'reduce'},
      {name: 'prefers-reduced-motion', value: 'reduce'},
      {name: 'prefers-color-scheme', value: theme}
     ]
    });
   }
   await configure(page);
   await page.goto(origin + '/#login');
   await assertGuest(page, 'Вход в аккаунт', theme, reduced);
   await takeShot(page, `login-${theme}-${reduced ? 'reduced' : 'glass'}`);
   await page.getByRole('link', {name: 'Создать аккаунт'}).click();
   await assertGuest(page, 'Создать аккаунт', theme, reduced);
   await takeShot(page, `register-${theme}-${reduced ? 'reduced' : 'glass'}`);
   await page.close();
  }
 }
 console.log('PASS: shared view, light/dark, reduced motion/transparency and narrow screen');

 const page = await browser.newPage({colorScheme: 'dark', reducedMotion: 'reduce'});
 await configure(page);
 await page.addInitScript(() => {
  const open = indexedDB.open.bind(indexedDB);
  globalThis.appearanceReads = [];
  indexedDB.open = (name, ...args) => {
   if (name === 'sombra-appearance-assets' || name === 'sombra-wallpaper-cache') globalThis.appearanceReads.push(name);
   return open(name, ...args);
  };
 });
 await page.goto(origin + '/#login');
 await page.getByRole('heading', {name: 'Вход в аккаунт'}).waitFor();
 const saved = await page.evaluate(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#50c010';
  ctx.fillRect(0, 0, 16, 16);
  const blob = await new Promise(resolve => canvas.toBlob(resolve));
  async function seed(name, store, key, value) {
   const db = await new Promise(resolve => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onsuccess = () => resolve(req.result);
   });
   await new Promise(resolve => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = resolve;
   });
   db.close();
  }
  const id = 'a'.repeat(32);
  await seed('sombra-wallpaper-cache', 'assets', id, {blob, saved: Date.now()});
  await seed('sombra-appearance-assets', 'images', 'app-background', blob);
  const selection = JSON.stringify({mode: 'custom', asset: {id, mime: 'image/png', source: 'web'}});
  localStorage.setItem('sombra.wallpaper.v1.app', selection);
  localStorage.setItem('sombra-background', 'light-beams');
  return selection;
 });
 await page.reload();
 await page.getByRole('heading', {name: 'Вход в аккаунт'}).waitFor();
 assert.deepEqual(
  await page.evaluate(() => globalThis.appearanceReads),
  [],
  'guest must not open either saved media store'
 );
 await page.getByLabel('Электронная почта').fill('appearance@example.test');
 await page.getByLabel('Пароль', {exact: true}).fill('mock-password-1');
 await page.getByRole('button', {name: 'Показать пароль'}).click();
 assert.equal(await page.getByLabel('Пароль', {exact: true}).getAttribute('type'), 'text');
 await page.getByRole('button', {name: 'Войти', exact: true}).click();
 await page.getByRole('alert').getByText('Неверный пароль').waitFor();
 await page.getByRole('button', {name: 'Войти по коду'}).click();
 await page.getByRole('heading', {name: 'Вход по коду'}).waitFor();
 await page.getByRole('button', {name: 'Вернуться ко входу с паролем'}).click();
 await page.getByRole('link', {name: 'Создать аккаунт'}).click();
 await page.getByLabel('Имя пользователя').fill('Проверка');
 await page.getByLabel('Электронная почта').fill('appearance@example.test');
 await page.getByLabel('Пароль', {exact: true}).fill('mock-password-2');
 await page.getByLabel('Подтвердите пароль').fill('mock-password-3');
 await page.getByRole('button', {name: 'Создать аккаунт', exact: true}).click();
 await page.getByRole('alert').getByText('Пароли не совпадают.', {exact: false}).waitFor();
 assert.equal(await page.locator(builtIn).count(), 1);
 await page.getByLabel('Подтвердите пароль').fill('mock-password-2');
 await page.getByRole('button', {name: 'Создать аккаунт', exact: true}).click();
 const restored = page.locator(custom + '[data-wallpaper-source="app"] img');
 await restored.waitFor();
 await restored.evaluate(image => image.decode());
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app')), saved);
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra-background')), 'light-beams');
 assert.equal(await page.locator(builtIn).count(), 0);
 console.log(
  'PASS: auth modes, errors, no access to stored media before login, original wallpaper restored after auth'
 );
 await page.close();

 const desktop = await browser.newPage({colorScheme: 'dark', reducedMotion: 'no-preference'});
 await configure(desktop);
 await desktop.addInitScript(() => {
  localStorage.setItem(
   'sombra.wallpaper.v1.app',
   JSON.stringify({
    mode: 'custom',
    asset: {id: 'a'.repeat(32), mime: 'image/png', source: 'desktop'}
   })
  );
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
  let callbackId = 0;
  window.__TAURI_INTERNALS__ = {
   metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main'}},
   transformCallback: () => ++callbackId,
   unregisterCallback() {},
   async invoke(command) {
    if (command === 'desktop_accounts') {
     return {accounts: [{id: 'test', name: 'Профиль теста', expired: true}], activeId: null};
    }
    if (command === 'read_wallpaper') {
     globalThis.desktopWallpaperRequested = true;
     return new ArrayBuffer(0);
    }
    if (command === 'remote_api') return {enabled: false};
    if (command === 'plugin:app|version') return '0.1.64';
    if (command === 'plugin:window|is_maximized') return false;
    return null;
   }
  };
 });
 await desktop.goto(origin);
 await assertGuest(desktop, 'Выберите аккаунт', 'dark', false);
 assert.equal(await desktop.getByRole('button', {name: /Профиль теста/}).count(), 1);
 await takeShot(desktop, 'desktop-picker-dark-glass');
 await desktop.getByRole('button', {name: 'Добавить аккаунт'}).click();
 await assertGuest(desktop, 'Вход в аккаунт', 'dark', false);
 await desktop.getByRole('link', {name: 'Создать аккаунт'}).click();
 await assertGuest(desktop, 'Создать аккаунт', 'dark', false);
 assert.equal(await desktop.evaluate(() => globalThis.desktopWallpaperRequested), undefined);
 console.log('PASS: desktop picker, desktop auth routing and no private wallpaper read before authentication');
 await desktop.close();

 const videoBytes = [...(await readFile(new URL('./wallpaper-test-fixture.webm', import.meta.url)))];
 const installation = await browser.newPage({colorScheme: 'dark', reducedMotion: 'no-preference'});
 await configure(installation);
 await installation.addInitScript(videoBytes => {
  const account = {id: 'factory-profile', username: 'owner', name: 'Чистая установка', bio: ''};
  let signedIn = false;
  let callbackId = 0;
  globalThis.resourceReads = [];
  globalThis.privateReads = [];
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
  window.__TAURI_INTERNALS__ = {
   metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main'}},
   transformCallback: () => ++callbackId,
   unregisterCallback() {},
   async invoke(command, args) {
    if (command === 'desktop_accounts')
     return {accounts: signedIn ? [account] : [], activeId: signedIn ? account.id : null};
    if (command === 'wallpaper_server_namespace') return 'https://local-fixture.example.test/api';
    if (command === 'read_bundled_wallpaper') {
     globalThis.resourceReads.push(args.still);
     if (sessionStorage.getItem('mock-broken-package') && !args.still) {
      return new Uint8Array([26, 69, 223, 163, 1, 2, 3]).buffer;
     }
     if (args.still) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      return (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer();
     }
     return new Uint8Array(videoBytes).buffer;
    }
    if (command === 'read_wallpaper') {
     globalThis.privateReads.push(args.id);
     throw new Error('No personal files on clean install');
    }
    if (command === 'remote_api') {
     const {op} = args.request;
     if (op === 'login') {
      signedIn = true;
      return {user: account};
     }
     if (op === 'me') return signedIn ? {user: account} : {};
     if (op === 'state')
      return {
       me: account,
       users: [account],
       groups: [],
       dialogs: [],
       messages: [],
       friends: [],
       stickers: [],
       bots: [],
       features: {}
      };
     if (op === 'mail_auth_status') return {enabled: false};
     if (op === 'sessions') return [];
     return {};
    }
    if (command === 'plugin:app|version') return '0.1.64';
    return null;
   }
  };
 }, videoBytes);
 await installation.goto(origin);
 await assertGuest(installation, 'Вход в аккаунт', 'dark', false, installedDefault);
 const installedVideo = installation.locator(installedDefault + ' video');
 await installedVideo.waitFor();
 await installation.waitForFunction(selector => {
  const video = document.querySelector(selector);
  return video && !video.paused && video.readyState >= 2 && video.currentTime > 0;
 }, installedDefault + ' video');
 assert.equal(await installedVideo.evaluate(video => video.muted), true);
 await installation.getByRole('link', {name: 'Создать аккаунт'}).click();
 await assertGuest(installation, 'Создать аккаунт', 'dark', false, installedDefault);
 await installation.getByRole('link', {name: 'Войти', exact: true}).click();
 await assertGuest(installation, 'Вход в аккаунт', 'dark', false, installedDefault);
 await installation.getByLabel('Электронная почта', {exact: true}).fill('owner@example.test');
 await installation.getByLabel('Пароль', {exact: true}).fill('mock-password-1');
 await installation.getByRole('button', {name: 'Войти', exact: true}).click();
 await installation.getByRole('button', {name: 'Настройки пользователя'}).waitFor();
 await installedVideo.waitFor();
 assert.equal(await installation.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app')), null);
 assert.deepEqual(await installation.evaluate(() => globalThis.privateReads), []);
 await installation.evaluate(() => sessionStorage.setItem('mock-broken-package', '1'));
 await installation.reload();
 await installation.locator(installedDefault + ' img').evaluate(image => image.decode());
 assert.deepEqual(await installation.evaluate(() => [...new Set(globalThis.resourceReads)]), [false, true]);
 await installation.close();
 console.log(
  'PASS: desktop resource wallpaper on a clean login, registration and after sign-in; shared player and image fallback'
 );

 const reuse = await browser.newPage({colorScheme: 'dark', reducedMotion: 'reduce'});
 reuse.on('pageerror', error => console.error('Desktop mock error:', error.message));
 await configure(reuse);
 await reuse.addInitScript(videoBytes => {
  const account = {
   id: 'wallpaper-owner',
   username: 'owner',
   name: 'Профиль владельца',
   email: 'owner@example.test',
   expired: true
  };
  const sibling = {id: 'other', username: 'other', name: 'Другой профиль', email: 'other@example.test', expired: true};
  const user = {...account, bio: ''};
  let activeId = null;
  let callbackId = 0;
  let listenerId = 0;
  let minimized = false;
  const callbacks = new Map();
  const nativeListeners = new Map();
  const steamRequests = new Map();
  globalThis.steamCalls = {starts: [], cancels: []};
  globalThis.settleSteam = value => {
   const last = globalThis.steamCalls.starts.at(-1);
   const request = steamRequests.get(last);
   if (typeof value === 'string') request?.resolve(value);
   else request?.reject(new Error('Steam не подтвердил аккаунт.'));
  };
  const emit = (event, payload) => {
   for (const [id, listener] of nativeListeners) {
    if (listener.event === event) callbacks.get(listener.handler)?.({event, id, payload});
   }
  };
  globalThis.setMockMinimized = value => {
   minimized = value;
   emit('tauri://resize', {width: 1280, height: 900});
  };
  globalThis.emitMockWindowFocus = value => emit(value ? 'tauri://focus' : 'tauri://blur');
  globalThis.mockWindowReady = () =>
   [...nativeListeners.values()].some(listener => listener.event === 'tauri://resize');
  globalThis.wallpaperReads = [];
  globalThis.titleBarWindowCalls = [];
  localStorage.setItem(
   'sombra.wallpaper.v1.app',
   JSON.stringify({
    mode: 'custom',
    asset: {id: 'a'.repeat(32), mime: 'video/webm', source: 'desktop'}
   })
  );
  localStorage.setItem('sombra.wallpaper.playback.v1', JSON.stringify({brightness: 73, saturation: 61, frameRate: 15}));
  localStorage.setItem('sombra-glass-blur', '20');
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
   unregisterListener(_event, id) {
    nativeListeners.delete(id);
   }
  };
  window.__TAURI_INTERNALS__ = {
   metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main'}},
   transformCallback: callback => {
    callbacks.set(++callbackId, callback);
    return callbackId;
   },
   unregisterCallback(id) {
    callbacks.delete(id);
   },
   async invoke(command, args) {
    if (
     ['start_dragging', 'toggle_maximize', 'minimize', 'close'].some(action => command === 'plugin:window|' + action)
    ) {
     globalThis.titleBarWindowCalls.push(command);
     return;
    }
    if (command === 'desktop_accounts') {
     return {accounts: sessionStorage.getItem('mock-multi-profile') ? [account, sibling] : [account], activeId};
    }
    if (command === 'wallpaper_server_namespace') return 'https://local-fixture.example.test/api';
    if (command === 'wallpaper_steam_sign_in') {
     globalThis.steamCalls.starts.push(args.attempt);
     return new Promise((resolve, reject) => steamRequests.set(args.attempt, {resolve, reject}));
    }
    if (command === 'wallpaper_steam_cancel') {
     globalThis.steamCalls.cancels.push(args.attempt);
     steamRequests.get(args.attempt)?.resolve('76561198000000000');
     return;
    }
    if (command === 'read_wallpaper_catalog')
     return args.library
      ? null
      : {
         folder: 'Local test catalog',
         items: [
          {
           id: '1234567890',
           title: 'Тестовое видео',
           kind: 'video',
           tags: ['Video'],
           importKind: 'video'
          }
         ],
         limited: false
        };
    if (command === 'import_wallpaper_catalog') {
     sessionStorage.setItem('mock-imported-wallpaper', args.id);
     const suffix = sessionStorage.getItem('mock-title-asset') || 'a';
     return {id: suffix.repeat(32), mime: 'video/webm', source: 'desktop'};
    }
    if (command === 'read_wallpaper') {
     globalThis.wallpaperReads.push(args.id);
     if (sessionStorage.getItem('mock-missing-wallpaper')) throw new Error('Cache file missing');
     return new Uint8Array(videoBytes).buffer;
    }
    if (command === 'remote_api') {
     const {op} = args.request;
     if (op === 'steam_workshop_search')
      return {
       configured: true,
       catalogFilters: true,
       items: [{id: '9007199254740993', title: 'Внешняя карточка Steam', kind: 'video', tags: [], previewUrl: null}]
      };
     if (op === 'login') {
      activeId = account.id;
      return {user};
     }
     if (op === 'me') return {user};
     if (op === 'state')
      return {
       me: user,
       email: account.email,
       users: [user],
       groups: [
        {
         id: 'titlebar-test-group',
         name: 'Группа для проверки каталога',
         owner: user.id,
         invite: 'titlebar-test-invite',
         members: [user.id],
         channels: [{id: 'titlebar-test-text', name: 'Общий', kind: 'text'}]
        }
       ],
       dialogs: [],
       messages: [],
       friends: [],
       stickers: [],
       bots: [],
       features: {}
      };
     if (op === 'sessions') return [];
     if (op === 'mail_auth_status') return {enabled: false};
     return {};
    }
    if (command === 'plugin:app|version') return '0.1.64';
    if (command === 'plugin:event|listen') {
     nativeListeners.set(++listenerId, args);
     return listenerId;
    }
    if (command === 'plugin:window|is_minimized') return minimized;
    if (command === 'plugin:window|is_maximized') return false;
    return null;
   }
  };
 }, videoBytes);
 await reuse.goto(origin);
 const picker = reuse.getByRole('heading', {name: 'Выберите аккаунт'});
 const ownerLogin = reuse.getByRole('heading', {name: 'Вход в аккаунт «Профиль владельца»'});
 const pickOwner = () => reuse.getByRole('button', {name: /Профиль владельца/}).click();
 const cancel = () => reuse.getByRole('button', {name: 'Отмена', exact: true}).click();
 const loginVideo = reuse.locator('[data-wallpaper-source="sign-in"] video');
 await picker.waitFor();
 const titleBar = reuse.locator('[data-slot="title-bar"]');
 const quickCatalog = titleBar.getByRole('button', {name: 'Открыть каталог обоев', exact: true});
 assert.equal(await quickCatalog.count(), 0, 'account selection does not have a wallpaper command');
 assert.deepEqual(await reuse.evaluate(() => globalThis.wallpaperReads), []);
 await pickOwner();
 await ownerLogin.waitFor();
 assert.equal(await quickCatalog.count(), 0, 'sign-in does not have a wallpaper command');
 await reuse.getByLabel('Пароль', {exact: true}).fill('mock-password-1');
 await reuse.getByRole('button', {name: 'Войти', exact: true}).click();
 await reuse.locator('[data-wallpaper-source="app"] video').waitFor();
 await reuse.waitForFunction(() => !!localStorage.getItem('sombra.sign-in-wallpaper.owner.v1'));
 await reuse.getByRole('button', {name: 'Настройки пользователя'}).click();
 try {
  await reuse.locator('.account-modal').waitFor();
 } catch (error) {
  await takeShot(reuse, 'desktop-mock-settings-failure');
  throw error;
 }
 const accountNavigation = reuse.getByRole('navigation', {name: 'Настройки учётной записи'});
 if (await accountNavigation.getByText('Внешний вид', {exact: true}).isVisible()) {
  await accountNavigation.getByText('Внешний вид', {exact: true}).click();
 } else {
  await reuse.getByRole('combobox', {name: 'Выбрать раздел настроек'}).click();
  await reuse.getByRole('option', {name: 'Внешний вид', exact: true}).click();
 }
 await reuse.getByRole('tab', {name: 'Фон', exact: true}).click();
 const steamSettings = reuse.getByRole('region', {name: 'Авторизация в Steam'});
 const signInSteam = {name: 'Войти через Steam', exact: true};
 const cancelSteam = {name: 'Отменить вход', exact: true};
 await steamSettings.waitFor();
 await steamSettings.getByRole('button', signInSteam).click();
 await steamSettings.getByRole('button', cancelSteam).click();
 await steamSettings.getByRole('button', signInSteam).waitFor();
 const canceled = await reuse.evaluate(() => JSON.parse(JSON.stringify(globalThis.steamCalls)));
 assert.equal(canceled.starts.length, 1);
 assert.deepEqual(canceled.cancels, canceled.starts, 'late completion of a canceled attempt cannot confirm Steam');
 const catalogTrigger = reuse.getByRole('button', {name: 'Выбрать фон', exact: true});
 await catalogTrigger.click();
 const catalogDialog = reuse.getByRole('dialog', {name: 'Каталог обоев'});
 await catalogDialog.getByRole('tab', {name: 'Установленные', exact: true}).waitFor();
 assert.equal(await catalogDialog.getByRole('button', {name: 'Открыть каталог', exact: true}).count(), 0);
 assert.equal(await catalogDialog.getByText('Войти в Steam в браузере', {exact: true}).count(), 0);
 assert.equal(await catalogDialog.getByText('Подписка и скачивание выполняются в Steam.', {exact: false}).count(), 0);
 const banner = catalogDialog.getByRole('complementary', {name: 'Подтверждение аккаунта Steam'});
 const installTestWallpaper = catalogDialog.getByRole('button', {name: 'Установить: Тестовое видео', exact: true});
 await banner.waitFor();
 assert.ok(await installTestWallpaper.isEnabled());
 await catalogDialog.getByRole('tab', {name: 'Steam Workshop', exact: true}).click();
 await catalogDialog.getByText('Внешняя карточка Steam', {exact: true}).waitFor();
 assert.ok(await catalogDialog.getByRole('link', {name: 'Скачать через Steam'}).isEnabled());
 assert.ok(await catalogDialog.getByRole('combobox', {name: 'Тип обоев Steam'}).isEnabled());
 await banner.getByRole('button', signInSteam).click();
 await banner.getByText('Завершите вход в браузере.', {exact: true}).waitFor();
 await reuse.evaluate(() => globalThis.settleSteam(false));
 await banner.getByRole('alert').waitFor();
 assert.equal(await banner.getByRole('alert').innerText(), 'Steam не подтвердил аккаунт.');
 await banner.getByRole('button', signInSteam).click();
 await catalogDialog.getByRole('button', {name: 'Найти', exact: true}).click();
 await reuse.evaluate(() => globalThis.settleSteam('76561198000000000'));
 await banner.waitFor({state: 'hidden'});
 assert.ok(await catalogDialog.getByRole('link', {name: 'Скачать через Steam'}).isEnabled());
 await catalogDialog.getByRole('tab', {name: 'Установленные', exact: true}).click();
 await installTestWallpaper.press('Enter');
 await catalogDialog.waitFor({state: 'hidden'});
 assert.equal(await reuse.evaluate(() => sessionStorage.getItem('mock-imported-wallpaper')), '1234567890');
 await reuse.waitForFunction(element => element === document.activeElement, await catalogTrigger.elementHandle());
 assert.equal(await reuse.getByRole('switch', {name: 'Показывать обои на экране входа'}).count(), 0);
 await steamSettings.getByText('SteamID: 76561198000000000.', {exact: true}).waitFor();
 await reuse.getByRole('tab', {name: 'Тема', exact: true}).click();
 await reuse.getByRole('switch', {name: 'Размытие заголовка окна', exact: true}).press('Space');
 await reuse.getByRole('button', {name: 'Закрыть настройки', exact: true}).click();
 await reuse.getByRole('button', {name: 'Группа для проверки каталога', exact: true}).click();
 assert.match(await titleBar.evaluate(el => globalThis.getComputedStyle(el).backdropFilter), /blur\(20px\)/);
 await titleBar.dispatchEvent('mousedown', {button: 0, detail: 1});
 await titleBar.dispatchEvent('mousedown', {button: 0, detail: 2});
 assert.deepEqual(await reuse.evaluate(() => globalThis.titleBarWindowCalls), [
  'plugin:window|start_dragging',
  'plugin:window|toggle_maximize'
 ]);
 const savedWallpaperKeys = () =>
  reuse.evaluate(() =>
   Object.keys(localStorage).filter(key => key.startsWith('sombra.wallpaper.v1.') && key !== 'sombra.wallpaper.v1.app')
  );
 const before = await savedWallpaperKeys();
 await quickCatalog.click();
 await catalogDialog.getByRole('tab', {name: 'Установленные', exact: true}).waitFor();
 assert.equal(await banner.count(), 0, 'title bar catalog reuses the already confirmed Steam identity');
 assert.equal(await reuse.evaluate(() => globalThis.titleBarWindowCalls.length), 2, 'catalog is not a drag target');
 await reuse.evaluate(() => sessionStorage.setItem('mock-title-asset', 'f'));
 await installTestWallpaper.press('Enter');
 await catalogDialog.waitFor({state: 'hidden'});
 await reuse.waitForFunction(
  () => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app'))?.asset.id === 'f'.repeat(32)
 );
 assert.deepEqual(
  await savedWallpaperKeys(),
  before,
  'quick apply inside a group only changes the application wallpaper'
 );
 await reuse.waitForFunction(element => element === document.activeElement, await quickCatalog.elementHandle());
 await quickCatalog.press('Enter');
 await catalogDialog.getByRole('tab', {name: 'Установленные', exact: true}).waitFor();
 await reuse.evaluate(() => sessionStorage.removeItem('mock-title-asset'));
 await installTestWallpaper.press('Enter');
 await catalogDialog.waitFor({state: 'hidden'});
 await reuse.waitForFunction(
  () => JSON.parse(localStorage.getItem('sombra.wallpaper.v1.app'))?.asset.id === 'a'.repeat(32)
 );
 await reuse.getByRole('button', {name: 'Настройки пользователя'}).click();
 if (await accountNavigation.getByText('Внешний вид', {exact: true}).isVisible()) {
  await accountNavigation.getByText('Внешний вид', {exact: true}).click();
 } else {
  await reuse.getByRole('combobox', {name: 'Выбрать раздел настроек'}).click();
  await reuse.getByRole('option', {name: 'Внешний вид', exact: true}).click();
 }
 await reuse.getByRole('tab', {name: 'Фон', exact: true}).click();
 await steamSettings.getByText('SteamID: 76561198000000000.', {exact: true}).waitFor();
 await steamSettings.getByRole('button', {name: 'Сбросить подтверждение', exact: true}).click();
 await catalogTrigger.click();
 await banner.getByRole('button', signInSteam).waitFor();
 await catalogDialog.getByRole('button', {name: 'Закрыть каталог', exact: true}).click();
 await catalogDialog.waitFor({state: 'hidden'});
 console.log(
  'PASS: shared Steam confirmation in settings and top Workshop banner, cancellation/retry/reset; browsing and install never gated (mock OpenID).'
 );
 await reuse.evaluate(() => {
  const scope = JSON.stringify(['https://local-fixture.example.test/api', 'wallpaper-owner']);
  localStorage.setItem('sombra.sign-in-wallpaper.hidden.v1.' + scope, '1');
  sessionStorage.setItem('mock-multi-profile', '1');
 });
 await reuse.reload();
 await picker.waitFor();
 assert.equal(await quickCatalog.count(), 0);
 assert.equal(await titleBar.evaluate(el => globalThis.getComputedStyle(el).backdropFilter), 'none');
 assert.equal(await loginVideo.count(), 0);
 await reuse.getByRole('button', {name: /Другой профиль/}).click();
 await reuse.getByRole('heading', {name: 'Вход в аккаунт «Другой профиль»'}).waitFor();
 assert.equal(await reuse.locator(builtIn).count(), 1);
 assert.deepEqual(await reuse.evaluate(() => globalThis.wallpaperReads), []);
 await cancel();
 await pickOwner();
 await ownerLogin.waitFor();
 await loginVideo.waitFor();
 await reuse.waitForFunction(() => document.querySelector('[data-wallpaper-source="sign-in"] video').readyState >= 2);
 assert.equal(await loginVideo.evaluate(video => video.paused), true);
 assert.equal(
  await loginVideo.evaluate(video => globalThis.getComputedStyle(video.parentElement).filter),
  'brightness(0.73) saturate(0.61)'
 );
 assert.deepEqual(await reuse.evaluate(() => [...new Set(globalThis.wallpaperReads)]), ['a'.repeat(32)]);
 await reuse.emulateMedia({reducedMotion: 'no-preference'});
 await reuse.waitForFunction(() => !document.querySelector('[data-wallpaper-source="sign-in"] video').paused);
 await takeShot(reuse, 'desktop-selected-profile-local-video');
 await reuse.waitForFunction(() => globalThis.mockWindowReady());
 await reuse.evaluate(() => {
  Object.defineProperty(document, 'hidden', {configurable: true, value: false});
  globalThis.emitMockWindowFocus(false);
  globalThis.setMockMinimized(true);
 });
 await reuse.waitForFunction(() => document.querySelector('[data-wallpaper-source="sign-in"] video')?.paused);
 await reuse.evaluate(() => globalThis.setMockMinimized(false));
 await reuse.waitForFunction(() => !document.querySelector('[data-wallpaper-source="sign-in"] video')?.paused);
 console.log('PASS: native mocked minimize/restore pauses selected-profile wallpaper independently of focus');
 await cancel();
 assert.equal(await loginVideo.count(), 0);
 await reuse.evaluate(() => sessionStorage.setItem('mock-missing-wallpaper', '1'));
 await pickOwner();
 await reuse.waitForFunction(() => globalThis.wallpaperReads.length >= 2);
 assert.equal(await reuse.locator(builtIn).count(), 1);
 assert.equal(await loginVideo.count(), 0);
 console.log(
  'PASS: cached sign-in video for selected verified profile only; obsolete opt-out ignored, reduced motion and missing-file fallback'
 );
 await reuse.close();
} finally {
 await browser.close();
}
