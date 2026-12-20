/* global getComputedStyle */
/*
 * Hold the synthetic chat snapshot while checking the actual DM sidebar in Chromium.
 * CHROME_PATH=/path/to/chromium PLAYWRIGHT_PATH=/path/to/playwright \
 * SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/dialog-list-skeleton-smoke.mjs
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const me = {id: 'skeleton-me', username: 'test-user', name: 'Проверка', bio: ''};
const peers = ['Алиса', 'Борис', 'Вера', 'Глеб'].map((name, i) => ({
 id: 'skeleton-peer-' + i,
 username: 'test-peer-' + i,
 name,
 bio: ''
}));
const state = {
 me,
 users: [me, ...peers],
 groups: [
  {
   id: 'skeleton-group',
   name: 'Тест группы',
   owner: me.id,
   members: [me.id],
   channels: [{id: 'room', name: 'Чат группы', kind: 'text'}]
  }
 ],
 dialogs: peers.map(peer => ({id: 'dm-' + peer.id, name: peer.name, members: [me.id, peer.id], kind: 'text'})),
 messages: [],
 friends: [],
 stickers: [],
 bots: [],
 features: {}
};

const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});
async function open({width, reducedMotion, colorScheme, snapshot}) {
 const page = await browser.newPage({viewport: {width, height: 800}, reducedMotion, colorScheme});
 const response = Promise.withResolvers();
 page.setDefaultTimeout(7500);
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  const op = request.postDataJSON()?.op;
  if (op === 'state') {
   await response.promise;
   return route.fulfill({json: snapshot});
  }
  return route.fulfill({json: {data: op === 'me' ? {user: me} : {}}});
 });
 await page.goto(origin, {waitUntil: 'domcontentloaded'});
 const list = page.locator('.dialog-list');
 const pending = page.getByText('Загрузка переписок…', {exact: true});
 const rows = list.locator('.dialog-row');
 await rows.first().waitFor();
 return {page, list, pending, rows, release: response.resolve};
}

function geometry(row, avatarSelector) {
 const {x, y, width, height} = row.getBoundingClientRect();
 const avatar = row.querySelector(avatarSelector).getBoundingClientRect();
 return {width, height, top: y, avatarX: avatar.x - x, avatarY: avatar.y - y, avatarSize: avatar.width};
}

try {
 for (const [width, reducedMotion, colorScheme] of [
  [1280, 'no-preference', 'dark'],
  [840, 'reduce', 'light']
 ]) {
  const {page, list, pending, rows, release} = await open({width, reducedMotion, colorScheme, snapshot: {data: state}});
  assert.equal(await list.getAttribute('aria-busy'), 'true');
  assert.equal(await pending.getAttribute('role'), 'status');
  assert.equal(await pending.getAttribute('class'), 'sr-only');
  assert.equal(await list.getByRole('button').count(), 0, 'placeholder rows cannot be clicked or tabbed to');
  assert.equal(await rows.count(), peers.length);
  const placeholderGeometry = await Promise.all(
   peers.map((_, i) => rows.nth(i).evaluate(geometry, '[data-slot="skeleton"]'))
  );
  const animation = await rows
   .first()
   .locator('[data-slot="skeleton"]')
   .first()
   .evaluate(avatar => getComputedStyle(avatar).animationName);
  assert.equal(animation, reducedMotion === 'reduce' ? 'none' : 'pulse');

  const search = page.getByRole('textbox', {name: 'Поиск переписок'});
  await search.fill('неизвестный');
  await page.getByText('Переписки не найдены', {exact: true}).waitFor();
  assert.equal(await rows.count(), 0);
  await search.fill('');
  await rows.first().waitFor();

  release();
  await list.getByRole('button').last().waitFor();
  assert.equal(await list.getAttribute('aria-busy'), 'false');
  assert.equal(await pending.count(), 0);
  const realGeometry = await Promise.all(peers.map((_, i) => rows.nth(i).evaluate(geometry, '.user-avatar')));
  assert.deepEqual(placeholderGeometry, realGeometry, 'placeholder widths, heights, avatar placement and row spacing');
  console.log(colorScheme + ' ' + width + 'px: ' + JSON.stringify(realGeometry[0]));
  await page.getByRole('button', {name: 'Тест группы', exact: true}).click();
  await page.getByRole('button', {name: 'Чат группы', exact: true}).waitFor();
  assert.equal(await list.count(), 0, 'group sidebar does not show the DM list');
  await page.close();
 }
 for (const snapshot of [{data: {...state, dialogs: []}}, {error: 'Синтетическая ошибка загрузки'}]) {
  const {page, list, rows, release} = await open({width: 1280, snapshot});
  release();
  await (
   snapshot.error
    ? page.getByRole('alert').filter({hasText: snapshot.error})
    : page.getByText('Пока нет переписок. Нажмите +, чтобы начать разговор.', {exact: true})
  )
   .first()
   .waitFor();
  assert.equal(await rows.count(), 0);
  assert.equal(await list.getAttribute('aria-busy'), 'false');
  if (snapshot.error) {
   assert.equal(await page.getByText('Загрузка переписок…', {exact: true}).count(), 0);
  }
  await page.close();
 }
 console.log('DM sidebar loading, filter, empty/error, reduced-motion and matching row geometry passed.');
} finally {
 await browser.close();
}
