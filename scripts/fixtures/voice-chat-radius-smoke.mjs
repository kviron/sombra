/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';

const loadModule = createRequire(import.meta.url);
const {chromium} = loadModule(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const me = {id: 'voice-glass-owner', username: 'test-owner', name: 'Алекс', bio: ''};
const friend = {id: 'voice-glass-friend', username: 'test-friend', name: 'Мира', bio: ''};
const text = {id: 'voice-glass-text', kind: 'text', name: 'Общий'};
const voice = {id: 'voice-glass-voice', kind: 'voice', name: 'Гостиная'};
const group = {
 id: 'voice-glass-group',
 name: 'Арт-студия',
 owner: me.id,
 invite: 'test-invite',
 members: [me.id, friend.id],
 channels: [text, voice]
};
const state = {
 me,
 users: [me, friend],
 groups: [group],
 dialogs: [],
 friends: [],
 stickers: [],
 bots: [],
 messages: Array.from({length: 30}, (_, i) => ({
  id: 'voice-fixture-message-' + i,
  channel: voice.id,
  user: i % 2 ? friend.id : me.id,
  text: 'Тест голосового чата ' + (i + 1),
  time: 1797685200 + i * 120
 }))
};
const exact = name => ({name, exact: true});
const button = (page, name) => page.getByRole('button', exact(name));
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});

try {
 await mkdir(output, {recursive: true});
 const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
 await page.addInitScript(() => {
  localStorage.setItem('mines-theme', 'dark');
  localStorage.setItem('sombra-glass-blur', '22');
 });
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
 const pane = page.locator('#voice-chat > .voice-chat-glass');
 assert.equal(await pane.count(), 0, 'ordinary group text chat has no voice-only wrapper');
 await button(page, voice.name).click();
 await pane.waitFor();
 const edit = pane.getByPlaceholder('Написать сообщение');
 await edit.fill('Черновик без отправки');
 const baseline = await pane.evaluate(element => {
  const rail = [...document.querySelectorAll('[data-slot="navigation-sidebar"]')].find(
   node => node.getBoundingClientRect().width > 0
  );
  const css = getComputedStyle(element);
  const surface = getComputedStyle(element, '::before');
  const corners = style => [
   style.borderTopLeftRadius,
   style.borderTopRightRadius,
   style.borderBottomLeftRadius,
   style.borderBottomRightRadius
  ];
  return {
   rail: corners(getComputedStyle(rail)),
   pane: corners(css),
   layer: corners(surface),
   overflow: css.overflow,
   filter: surface.backdropFilter,
   pointer: surface.pointerEvents,
   leftGutter: rail.getBoundingClientRect().left - document.querySelector('.chat-shell').getBoundingClientRect().left,
   rightGutter: element.parentElement.getBoundingClientRect().right - element.getBoundingClientRect().right
  };
 });
 assert(Number.parseFloat(baseline.rail[0]) > 0);
 assert.deepEqual(baseline.pane, baseline.rail, 'same radius as navigation rail');
 assert.deepEqual(baseline.layer, baseline.rail, 'glass backing is clipped at the same corners');
 assert.equal(baseline.overflow, 'hidden');
 assert.equal(baseline.pointer, 'none');
 assert.equal(baseline.leftGutter, 6);
 assert.equal(baseline.rightGutter, 6);
 const transcriptInset = await pane.locator('.voice-messages').evaluate(element => getComputedStyle(element).marginTop);
 assert.equal(transcriptInset, '6px');
 assert.match(baseline.filter, /blur\(22px\)/, 'the current glass setting remains active');
 const scroller = pane.locator('.message-scroll');
 const canScroll = await scroller.evaluate(element => {
  element.scrollTop = 0;
  element.scrollTop = Math.min(120, element.scrollHeight - element.clientHeight);
  return element.scrollTop > 0;
 });
 assert(canScroll, 'transcript remains scrollable');
 const fade = pane.locator('.voice-scroll-fade');
 await fade.waitFor();
 const fadeStyle = await fade.evaluate(element => {
  const box = element.getBoundingClientRect();
  const viewport = element.parentElement.querySelector('.message-scroll');
  const view = viewport.getBoundingClientRect();
  const css = getComputedStyle(element);
  return [view.top, view.bottom, box.top, box.bottom, box.height, css.maskImage, css.pointerEvents, css.backdropFilter];
 });
 assert(fadeStyle[2] >= fadeStyle[0] && fadeStyle[3] < fadeStyle[1] && fadeStyle[4] <= 20);
 assert.match(fadeStyle[5], /linear-gradient/);
 assert.equal(fadeStyle[6], 'none');
 assert.equal(fadeStyle[7], 'blur(6px)');
 assert.equal(await scroller.evaluate(element => getComputedStyle(element).maskImage), 'none');
 await scroller.evaluate(element => {
  element.scrollTop = 0;
 });
 await fade.waitFor({state: 'detached'});
 assert(await pane.getByRole('heading', {name: /Чат канала/}).isVisible());
 await scroller.evaluate(element => {
  element.scrollTop = 100;
 });
 await fade.waitFor();
 await edit.focus();
 assert(await edit.evaluate(element => element === document.activeElement));
 const resize = page.getByRole('separator', exact('Ширина чата канала'));
 await resize.waitFor();
 const width = (await pane.boundingBox()).width;
 await resize.press('ArrowLeft');
 assert.notEqual((await pane.boundingBox()).width, width, 'keyboard resizing still works');
 await pane.screenshot({path: path.join(output, 'sombra-voice-chat-rounded-wide.png')});
 await button(page, 'Свернуть чат комнаты').press('Enter');
 await pane.waitFor({state: 'hidden'});
 await button(page, 'Открыть чат комнаты').press('Enter');
 await pane.waitFor();
 await page.setViewportSize({width: 900, height: 880});
 await page.getByRole('separator', exact('Высота чата канала')).waitFor();
 assert.equal(await edit.inputValue(), 'Черновик без отправки');
 assert.equal(await pane.evaluate(element => getComputedStyle(element, '::before').backdropFilter), baseline.filter);
 assert.equal(await pane.evaluate(element => getComputedStyle(element).borderRadius), baseline.rail[0]);
 await pane.screenshot({path: path.join(output, 'sombra-voice-chat-rounded-narrow.png')});
 await page.setViewportSize({width: 470, height: 880});
 assert.equal(await pane.evaluate(element => getComputedStyle(element).marginInlineEnd), '4px');
 assert.equal(
  await page
   .locator('[data-slot="navigation-sidebar"]:visible')
   .evaluate(element => getComputedStyle(element).marginInlineStart),
  '4px'
 );
 await edit.focus();
 assert(await edit.evaluate(element => element === document.activeElement));
 await page.setViewportSize({width: 900, height: 880});
 await button(page, text.name).click();
 assert.equal(await pane.count(), 0, 'the radius remains scoped to the voice pane');
 console.log(
  'PASS voice chat: shared radius and gutters, bounded scroll fade, horizontal/vertical layouts, keyboard resize, composer and close/reopen.'
 );
} finally {
 await browser.close();
}
