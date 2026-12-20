/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';

const loadModule = createRequire(import.meta.url);
const {chromium} = loadModule(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const storageKey = 'sombra-glass-title-bar';
const me = {id: 'title-glass-owner', username: 'test-owner', name: 'Алекс', bio: ''};
const state = {me, users: [me], groups: [], dialogs: [], friends: [], stickers: [], bots: [], messages: []};
const exact = name => ({name, exact: true});
const button = (page, name) => page.getByRole('button', exact(name));
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});

try {
 await mkdir(output, {recursive: true});
 const page = await browser.newPage({
  viewport: {width: 1280, height: 900},
  reducedMotion: 'reduce',
  colorScheme: 'dark'
 });
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  return route.fulfill({json: {data: {me: {user: me}, sessions: [], state}[request.postDataJSON()?.op] ?? {}}});
 });
 await page.goto(origin);

 const titleBar = page.locator('.chat-window > [data-slot="title-bar"]');
 const enabled = page.getByRole('switch', exact('Размытие заголовка окна'));
 const style = () =>
  titleBar.evaluate(element => {
   const css = getComputedStyle(element);
   return [css.backgroundColor, css.backdropFilter, css.height];
  });
 const sidebarStyle = () =>
  page.locator('[data-slot="navigation-sidebar"]:visible').evaluate(element => {
   const css = getComputedStyle(element);
   return [css.backgroundColor, css.backdropFilter];
  });
 const assertShared = async () => assert.deepEqual((await style()).slice(0, 2), await sidebarStyle());
 async function openAppearance() {
  await button(page, 'Настройки пользователя').click();
  await page
   .getByRole('navigation', {name: 'Настройки учётной записи'})
   .getByText('Внешний вид', {exact: true})
   .click();
  await enabled.waitFor();
 }
 const close = () => button(page, 'Закрыть настройки').click();
 await titleBar.waitFor();
 const original = await style();
 assert.deepEqual(original.slice(0, 2), ['rgba(0, 0, 0, 0)', 'none']);

 await openAppearance();
 assert.equal(await enabled.isChecked(), false);
 await page.getByRole('tab', exact('Фон')).click();
 const png = Buffer.from(
  await page.evaluate(() => {
   const canvas = document.createElement('canvas');
   canvas.width = 1200;
   canvas.height = 720;
   const context = canvas.getContext('2d');
   for (let x = 0; x < canvas.width; x += 16) {
    context.fillStyle = x % 48 ? '#faf3b5' : '#283158';
    context.fillRect(x, 0, 16, canvas.height);
   }
   return canvas.toDataURL('image/png').split(',')[1];
  }),
  'base64'
 );
 const chooser = page.waitForEvent('filechooser');
 await button(page, 'Выбрать файл').click();
 await (await chooser).setFiles({name: 'titlebar-high-contrast.png', mimeType: 'image/png', buffer: png});
 await button(page, 'Заменить обои').waitFor();
 await page.locator('[data-app-background="custom"] img').waitFor();
 await page.getByRole('tab', exact('Тема')).click();
 await enabled.press('Space');
 assert.equal(await enabled.isChecked(), true);
 await assertShared();
 assert.match((await style())[1], /blur\(14px\)/);
 assert.equal((await style())[2], original[2], 'glass does not change window chrome geometry');
 const blur = page.getByRole('slider', exact('Размытие стекла'));
 await blur.press('End');
 await assertShared();
 assert.match((await style())[1], /blur\(28px\)/);
 await close();
 await titleBar.screenshot({path: path.join(output, 'sombra-titlebar-dark.png')});

 const quickCatalog = titleBar.getByRole('button', exact('Открыть каталог обоев'));
 await quickCatalog.press('Enter');
 const catalog = page.getByRole('dialog', exact('Каталог обоев'));
 await catalog.getByRole('tab', exact('Steam Workshop')).waitFor();
 await page.keyboard.press('Escape');
 await catalog.waitFor({state: 'hidden'});
 await page.waitForFunction(element => element === document.activeElement, await quickCatalog.elementHandle());
 await titleBar.getByRole('button', exact('Включить светлую тему')).click();
 await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
 await assertShared();
 await titleBar.screenshot({path: path.join(output, 'sombra-titlebar-light.png')});
 await page.reload();
 await titleBar.waitFor();
 assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), 'true');
 assert.match((await style())[1], /blur\(28px\)/);
 await openAppearance();
 assert.equal(await enabled.isChecked(), true);
 await enabled.press('Space');
 assert.equal(await enabled.isChecked(), false);
 assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), null);
 assert.deepEqual((await style()).slice(0, 2), original.slice(0, 2));
 assert.match((await sidebarStyle())[1], /blur\(28px\)/, 'turning off the title bar leaves other panels alone');
 await close();
 await page.setViewportSize({width: 430, height: 850});
 await page.reload();
 assert.deepEqual((await style()).slice(0, 2), original.slice(0, 2));
 await titleBar.getByRole('button', exact('Включить тёмную тему')).waitFor();
 await quickCatalog.waitFor();
 console.log(
  'PASS titlebar glass: optional shared material over bright wallpaper, light/dark, saved reset, narrow viewport and keyboard catalog.'
 );
} finally {
 await browser.close();
}
