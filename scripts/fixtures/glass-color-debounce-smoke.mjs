/* global document, HTMLInputElement */
/* Run with Vite plus PLAYWRIGHT_PATH and optionally CHROME_PATH/SOMBRA_URL. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const key = 'sombra-glass-color';
const me = {id: 'glass-test-user', username: 'test-owner', name: 'Мира', bio: ''};
const state = {me, users: [me], groups: [], dialogs: [], friends: [], stickers: [], bots: [], messages: []};
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});

try {
 const page = await browser.newPage({reducedMotion: 'reduce'});
 page.setDefaultTimeout(7500);
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  const response = {me: {user: me}, sessions: [], state};
  return route.fulfill({json: {data: response[request.postDataJSON()?.op] ?? {}}});
 });
 await page.goto(origin);
 await page.getByRole('button', {name: 'Настройки пользователя', exact: true}).click();
 await page.getByRole('navigation', {name: 'Настройки учётной записи'}).getByText('Внешний вид', {exact: true}).click();
 const picker = page.locator('#glass-color');
 await picker.waitFor();

 const applied = () =>
  page.evaluate(
   key => [document.documentElement.style.getPropertyValue('--glass-color-custom'), localStorage.getItem(key)],
   key
  );
 const pick = color =>
  picker.evaluate((input, color) => {
   // Bypass React's value tracker as the OS color dialog would.
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, color);
   input.dispatchEvent(new Event('input', {bubbles: true}));
   input.dispatchEvent(new Event('change', {bubbles: true}));
  }, color);
 await page.evaluate(key => {
  const original = Storage.prototype.setItem;
  globalThis.glassWrites = [];
  Storage.prototype.setItem = function (name, value) {
   if (this === localStorage && name === key) globalThis.glassWrites.push(value);
   return original.call(this, name, value);
  };
 }, key);
 await page.clock.install();
 await page.clock.pauseAt(new Date(Date.now() + 2000));

 for (const color of ['#226699', '#3377aa', '#4488bb', '#5599cc', '#66aadd', '#77bbee']) {
  await pick(color);
  assert.equal(await picker.inputValue(), color, 'the picker tracks the draft immediately');
  await page.clock.runFor(40);
  assert.deepEqual(await applied(), ['', null], 'neither glass nor preferences change during a burst');
 }
 assert.deepEqual(await page.evaluate(() => globalThis.glassWrites), []);
 await page.clock.runFor(180);
 assert.deepEqual(await applied(), ['#77bbee', '#77bbee']);
 assert.deepEqual(await page.evaluate(() => globalThis.glassWrites), ['#77bbee'], 'only the last color is written');

 await pick('#dd7755');
 await page.getByRole('button', {name: 'Сбросить цвет стекла'}).evaluate(el => el.click());
 await page.clock.runFor(250);
 assert.deepEqual(await applied(), ['', null], 'a pending edit cannot undo an immediate reset');
 assert.deepEqual(await page.evaluate(() => globalThis.glassWrites), ['#77bbee']);

 await pick('#339944');
 await page.getByRole('tab', {name: 'Фон', exact: true}).evaluate(el => el.click());
 await picker.waitFor({state: 'detached'});
 assert.deepEqual(await applied(), ['#339944', '#339944'], 'leaving the picker commits the last color');
 await page.clock.runFor(250);
 assert.deepEqual(await page.evaluate(() => globalThis.glassWrites), ['#77bbee', '#339944']);
 await page.clock.resume();
 await page.reload();
 await page.waitForFunction(
  () => document.documentElement.style.getPropertyValue('--glass-color-custom') === '#339944'
 );
 assert.deepEqual(await applied(), ['#339944', '#339944'], 'the committed color survives reload');

 console.log('PASS: glass draft, trailing application, single writes, reset, closing, and persistence');
} finally {
 await browser.close();
}
