/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';

const loadModule = createRequire(import.meta.url);
const {chromium} = loadModule(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const me = {id: 'materials-owner', username: 'test-owner', name: 'Алекс', bio: ''};
const friend = {id: 'materials-friend', username: 'test-friend', name: 'Мира', bio: ''};
const channel = {id: 'materials-group-text', kind: 'text', name: 'Общий'};
const group = {
 id: 'materials-group',
 name: 'Арт-студия',
 owner: me.id,
 invite: 'test-invite',
 members: [me.id, friend.id],
 channels: [channel]
};
const dm = {id: 'materials-direct', name: 'Личные сообщения', members: [me.id, friend.id], kind: 'text'};
const state = {
 me,
 users: [me, friend],
 groups: [group],
 dialogs: [dm],
 friends: [],
 stickers: [],
 bots: [],
 messages: [channel, dm].map(({id}) => ({
  id: id + '-message',
  channel: id,
  user: friend.id,
  text: 'Образец: [Документация](https://example.test/guide)',
  time: 1797685200
 }))
};
const exact = name => ({name, exact: true});
const button = (page, name) => page.getByRole('button', exact(name));
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});

try {
 await mkdir(output, {recursive: true});
 const page = await browser.newPage({viewport: {width: 1360, height: 840}, reducedMotion: 'reduce'});
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  return route.fulfill({json: {data: {me: {user: me}, sessions: [], state}[request.postDataJSON()?.op] ?? []}});
 });
 await page.goto(origin);
 await button(page, group.name).click();
 await button(page, 'Настройки пользователя').click();
 await page.getByRole('navigation', {name: 'Настройки учётной записи'}).getByText('Внешний вид', {exact: true}).click();
 await page.getByRole('tab', exact('Фон')).click();
 const png = Buffer.from(
  await page.evaluate(() => {
   const canvas = document.createElement('canvas');
   canvas.width = 1200;
   canvas.height = 720;
   const context = canvas.getContext('2d');
   const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
   gradient.addColorStop(0, '#263e75');
   gradient.addColorStop(0.55, '#4775a8');
   gradient.addColorStop(1, '#ef986e');
   context.fillStyle = gradient;
   context.fillRect(0, 0, canvas.width, canvas.height);
   return canvas.toDataURL('image/png').split(',')[1];
  }),
  'base64'
 );
 const chooser = page.waitForEvent('filechooser');
 await button(page, 'Выбрать файл').click();
 await (await chooser).setFiles({name: 'synthetic.png', mimeType: 'image/png', buffer: png});
 await button(page, 'Заменить обои').waitFor();
 await button(page, 'Закрыть настройки').click();
 const wallpaper = page.locator('[data-app-background="custom"] img');
 await wallpaper.waitFor();

 const panel = page.getByRole('complementary', exact('Материалы переписки'));
 async function verify({theme, width, material, route}) {
  await page.setViewportSize({width, height: 840});
  await page.evaluate(
   ({theme, material}) => {
    localStorage.setItem('mines-theme', theme);
    localStorage.setItem('sombra-glass-color', material);
    localStorage.setItem('sombra-glass-tint', theme === 'dark' ? '18' : '67');
    localStorage.setItem('sombra-glass-blur', theme === 'dark' ? '4' : '26');
   },
   {theme, material}
  );
  await page.reload();
  await wallpaper.waitFor();
  if (route === 'group') {
   await button(page, group.name).click();
  } else {
   await button(page, 'Личные сообщения').click();
   await page.locator('[aria-label="Переписки"]').getByRole('button').first().click();
  }
  await button(page, 'Открыть материалы переписки').click();
  await panel.getByRole('heading', exact('Материалы чата')).waitFor();
  const style = await panel.evaluate(element => {
   const probe = element.parentElement.appendChild(document.createElement('span'));
   probe.className = 'glass-raised';
   const raised = getComputedStyle(probe);
   const css = getComputedStyle(element);
   const measured = {
    background: css.backgroundColor,
    expectedBackground: raised.backgroundColor,
    filter: css.backdropFilter,
    expectedFilter: raised.backdropFilter,
    position: css.position,
    radius: css.borderRadius,
    margin: css.marginInlineEnd,
    gap: element.parentElement.getBoundingClientRect().right - element.getBoundingClientRect().right
   };
   probe.remove();
   return measured;
  });
  assert.equal(style.background, style.expectedBackground, 'panel uses the active shared glass surface');
  assert.equal(style.filter, style.expectedFilter, 'panel uses the shared blur setting');
  assert.match(style.filter, /blur/);
  assert.equal(style.position, width < 1280 ? 'absolute' : 'static');
  assert.equal(style.radius, '14px');
  assert.equal(style.margin, '6px');
  assert(Math.abs(style.gap - 6) <= 1, 'right gutter remains visible without overflow');
  await panel.getByRole('button', {name: /Ссылки/}).click();
  await panel.getByRole('heading', exact('Ссылки')).waitFor();
  await panel.screenshot({path: path.join(output, `sombra-materials-${theme}-${route}.png`)});
  return style;
 }
 const desktop = await verify({theme: 'dark', width: 1360, material: '#5599d0', route: 'group'});
 const compact = await verify({theme: 'light', width: 818, material: '#b96579', route: 'dm'});
 assert.notEqual(desktop.background, compact.background, 'theme and glass changes remain visible');
 assert.notEqual(desktop.filter, compact.filter, 'glass blur values affect this panel');
 console.log('PASS materials: shared glass in group/DM, desktop/narrow, light/dark, custom wallpaper and Links view.');
} finally {
 await browser.close();
}
