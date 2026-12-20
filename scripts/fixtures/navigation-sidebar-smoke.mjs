/* global document */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const me = {id: 'wallpaper-sidebar-user', username: 'test-owner', name: 'Проверка', bio: ''};
const state = {me, users: [me], groups: [], dialogs: [], friends: [], stickers: [], bots: [], messages: []};
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});
try {
 const page = await browser.newPage({viewport: {width: 1380, height: 920}, reducedMotion: 'reduce'});
 page.setDefaultTimeout(7500);
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  return route.fulfill({json: {data: {me: {user: me}, sessions: [], state}[request.postDataJSON()?.op] ?? {}}});
 });
 await page.goto(origin);

 const home = page.locator('.server-rail:visible').getByRole('button', {name: 'Личные сообщения', exact: true}).first();
 const verifyGeometry = async () => {
  const box = await page.waitForFunction(() => {
   for (const rail of document.querySelectorAll('.server-rail')) {
    const rect = rail.getBoundingClientRect();
    const button = rail.querySelector('[aria-label="Личные сообщения"]');
    if (!rect.width || !button) continue;
    const home = button.getBoundingClientRect();
    if (home.width) return [rect.width, home.width, home.height, home.y - rect.y];
   }
  });
  assert.deepEqual(await box.jsonValue(), [48, 40, 40, 5]);
 };
 await verifyGeometry();
 await home.focus();
 assert.equal(await home.evaluate(el => el.matches(':focus-visible')), true);
 await page.setViewportSize({width: 900, height: 700});
 await verifyGeometry();
 console.log('Sidebar: 48 px, 40 px focusable buttons, and 5 px top inset on both widths.');
} finally {
 await browser.close();
}
