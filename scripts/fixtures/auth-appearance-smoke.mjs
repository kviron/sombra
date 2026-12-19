/* global document, indexedDB, window */
/*
 * Actual browser auth pages, synthetic users and mocked auth API only.
 * CHROME_PATH=/path/to/chromium PLAYWRIGHT_PATH=/path/to/playwright \
 * SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/auth-appearance-smoke.mjs
 * Set AUTH_SCREENSHOTS to an existing directory to save synthetic captures.
 * With a separately built synthetic poster/loop, set SOMBRA_VERIFY_BUNDLED=1 to cover packaged defaults.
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
const checkBundled = process.env.SOMBRA_VERIFY_BUNDLED === '1';
const builtIn = checkBundled ? '[data-app-background="bundled"]' : '[data-app-background="mesh"]';
const custom = '[data-app-background="custom"]:not([data-wallpaper-source="bundled-loop"])';
const bundledPoster = '[data-bundled-wallpaper-poster]';
const bundledVideo = '[data-wallpaper-source="bundled-loop"] video';

async function configure(page, {authenticated = false} = {}) {
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  return api(route, request.postDataJSON()?.op);
 });
 page.setDefaultTimeout(7500);

 let loggedIn = authenticated;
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

async function assertGuest(page, name, theme, reduced) {
 const panel = page.getByRole('region', {name, exact: true});
 await panel.waitFor();
 assert.equal(await panel.evaluate(el => el.matches('.glass-raised.auth-surface')), true);
 assert.equal(await page.locator(builtIn).count(), 1);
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
  assert.equal(await page.locator(builtIn + ' canvas').count(), 0);
 } else {
  assert.ok(appearance.alpha >= 80 && appearance.alpha < 255, 'panel must be translucent, not invisible or opaque');
  assert.match(appearance.backdropFilter, /blur/);
 }
}

async function assertBundled(page, reduced) {
 const poster = page.locator(bundledPoster);
 await poster.waitFor();
 await poster.evaluate(image => image.decode());
 const posterUrl = new URL(await poster.evaluate(image => image.currentSrc));
 assert.equal(posterUrl.origin, origin);
 assert.match(posterUrl.pathname, /\/assets\/poster-[^/]+\.webp$/);
 if (reduced) {
  await page.locator(bundledVideo).waitFor({state: 'detached'});
 } else {
  await page.waitForFunction(selector => {
   const video = document.querySelector(selector);
   return video && !video.paused && video.readyState >= 2 && video.currentTime > 0;
  }, bundledVideo);
  const {url, muted, loop} = await page
   .locator(bundledVideo)
   .evaluate(video => ({url: video.currentSrc, muted: video.muted, loop: video.loop}));
  const loopUrl = new URL(url);
  assert.equal(loopUrl.origin, origin);
  assert.match(loopUrl.pathname, /\/assets\/loop-[^/]+\.webm$/);
  assert.equal(muted, true);
  assert.equal(loop, true);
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
   if (checkBundled) await assertBundled(page, reduced);
   await takeShot(page, `login-${theme}-${reduced ? 'reduced' : 'glass'}`);
   await page.getByRole('link', {name: 'Создать аккаунт'}).click();
   await assertGuest(page, 'Создать аккаунт', theme, reduced);
   if (checkBundled) await assertBundled(page, reduced);
   await takeShot(page, `register-${theme}-${reduced ? 'reduced' : 'glass'}`);
   await page.close();
  }
 }
 console.log('PASS: shared view, light/dark, reduced motion/transparency and narrow screen');

 if (checkBundled) {
  const freshChat = await browser.newPage({reducedMotion: 'no-preference'});
  await configure(freshChat, {authenticated: true});
  await freshChat.goto(origin);
  await freshChat.getByRole('button', {name: 'Настройки пользователя'}).waitFor();
  await assertBundled(freshChat, false);
  assert.equal(await freshChat.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app')), null);
  await freshChat.evaluate(() => {
   Object.defineProperty(document, 'hidden', {configurable: true, value: true});
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await freshChat.waitForFunction(selector => document.querySelector(selector)?.paused, bundledVideo);
  await freshChat.evaluate(() => {
   const key = 'sombra.wallpaper.playback.v1';
   localStorage.setItem(key, JSON.stringify({pauseWhenHidden: false}));
   window.dispatchEvent(new window.StorageEvent('storage', {key}));
  });
  await freshChat.waitForFunction(selector => !document.querySelector(selector)?.paused, bundledVideo);
  await freshChat.emulateMedia({reducedMotion: 'reduce'});
  await assertBundled(freshChat, true);
  await freshChat.close();

  const noVideo = await browser.newPage({reducedMotion: 'no-preference', colorScheme: 'light'});
  await configure(noVideo);
  let requests = 0;
  await noVideo.route('**/assets/loop-*.webm', route => {
   requests++;
   return route.abort();
  });
  const videoRequest = noVideo.waitForRequest('**/assets/loop-*.webm');
  await noVideo.goto(origin + '/#login');
  await videoRequest;
  await assertGuest(noVideo, 'Вход в аккаунт', 'light', false);
  await noVideo.waitForFunction(selector => {
   const poster = document.querySelector(selector);
   return poster?.complete && poster.naturalWidth > 0;
  }, bundledPoster);
  await noVideo.locator(bundledVideo).waitFor({state: 'detached'});
  assert.equal(requests, 1);
  await noVideo.close();

  const noPoster = await browser.newPage({reducedMotion: 'no-preference'});
  await configure(noPoster);
  await noPoster.route('**/assets/poster-*.webp', route => route.abort());
  await noPoster.goto(origin + '/#login');
  await noPoster.locator('[data-app-background="mesh"]').waitFor();
  assert.equal(await noPoster.locator(bundledVideo).count(), 0);
  await noPoster.close();
  console.log(
   'PASS: build-packaged same-origin wallpaper before sign-in and in fresh chat, no personal preference written, static accessibility and missing-file fallbacks'
  );
 }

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

 const reuse = await browser.newPage({colorScheme: 'dark', reducedMotion: 'reduce'});
 reuse.on('pageerror', error => console.error('Desktop mock error:', error.message));
 await configure(reuse);
 const videoBytes = [...(await readFile(new URL('./wallpaper-test-fixture.webm', import.meta.url)))];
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
    if (command === 'desktop_accounts') {
     return {accounts: sessionStorage.getItem('mock-multi-profile') ? [account, sibling] : [account], activeId};
    }
    if (command === 'wallpaper_server_namespace') return 'https://local-fixture.example.test/api';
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
     return {id: 'a'.repeat(32), mime: 'video/webm', source: 'desktop'};
    }
    if (command === 'read_wallpaper') {
     globalThis.wallpaperReads.push(args.id);
     if (sessionStorage.getItem('mock-missing-wallpaper')) throw new Error('Cache file missing');
     return new Uint8Array(videoBytes).buffer;
    }
    if (command === 'remote_api') {
     const {op} = args.request;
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
       groups: [],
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
 assert.deepEqual(await reuse.evaluate(() => globalThis.wallpaperReads), []);
 await pickOwner();
 await ownerLogin.waitFor();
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
 const catalogTrigger = reuse.getByRole('button', {name: 'Выбрать фон', exact: true});
 await catalogTrigger.click();
 const catalogDialog = reuse.getByRole('dialog', {name: 'Каталог обоев'});
 await catalogDialog.getByRole('tab', {name: 'Установленные', exact: true}).waitFor();
 assert.equal(await catalogDialog.getByRole('button', {name: 'Открыть каталог', exact: true}).count(), 0);
 await catalogDialog.getByRole('button', {name: 'Установить фон', exact: true}).click();
 await catalogDialog.waitFor({state: 'hidden'});
 assert.equal(await reuse.evaluate(() => sessionStorage.getItem('mock-imported-wallpaper')), '1234567890');
 await reuse.waitForFunction(element => element === document.activeElement, await catalogTrigger.elementHandle());
 const showOnLogin = reuse.getByRole('switch', {name: 'Показывать обои на экране входа'});
 assert.equal(await showOnLogin.isChecked(), true);
 await showOnLogin.click();
 assert.equal(await showOnLogin.isChecked(), false);
 await reuse.reload();
 await picker.waitFor();
 await pickOwner();
 await ownerLogin.waitFor();
 assert.equal(await reuse.locator(builtIn).count(), 1);
 assert.deepEqual(await reuse.evaluate(() => globalThis.wallpaperReads), []);

 await reuse.evaluate(() => {
  const scope = JSON.stringify(['https://local-fixture.example.test/api', 'wallpaper-owner']);
  localStorage.removeItem('sombra.sign-in-wallpaper.hidden.v1.' + scope);
  sessionStorage.setItem('mock-multi-profile', '1');
 });
 await reuse.reload();
 await picker.waitFor();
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
  'PASS: cached sign-in video for selected verified profile only; opt-out, reduced motion and missing-file fallback'
 );
 await reuse.close();
} finally {
 await browser.close();
}
