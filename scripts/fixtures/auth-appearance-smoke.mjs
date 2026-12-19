/* global document, indexedDB, window */
/*
 * Actual browser auth pages, synthetic users and mocked auth API only.
 * CHROME_PATH=/path/to/chromium PLAYWRIGHT_PATH=/path/to/playwright \
 * SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/auth-appearance-smoke.mjs
 * Set AUTH_SCREENSHOTS to an existing directory to save synthetic captures.
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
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
const custom = '[data-app-background="custom"]';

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
} finally {
 await browser.close();
}
