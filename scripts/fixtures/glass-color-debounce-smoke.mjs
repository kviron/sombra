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
 const glassHex = page.getByRole('textbox', {name: 'HEX цвета стекла'});
 const accentHex = page.getByRole('textbox', {name: 'HEX акцентного цвета'});
 await picker.waitFor();
 const labels = await page.locator('[data-slot="settings-field-label"]').allTextContents();
 const ordered = ['Затемнение стекла', 'Размытие стекла', 'Цвет стекла', 'Акцентный цвет'].map(label =>
  labels.findIndex(text => text.startsWith(label))
 );
 assert(ordered.every((index, i) => index >= 0 && (i === 0 || index > ordered[i - 1])));
 const sliders = [
  {
   name: 'Затемнение стекла',
   max: '100',
   reset: 'Сбросить затемнение стекла',
   stored: 'sombra-glass-tint',
   value: '35'
  },
  {name: 'Размытие стекла', max: '28', reset: 'Сбросить размытие стекла', stored: 'sombra-glass-blur', value: '14'}
 ];
 for (const {name, max, reset, stored, value} of sliders) {
  const slider = page.getByRole('slider', {name});
  assert.equal(await slider.getAttribute('data-slot'), 'slider-thumb');
  assert.equal(await slider.getAttribute('aria-valuemin'), '0');
  assert.equal(await slider.getAttribute('aria-valuemax'), max);
  const track = slider.locator('xpath=ancestor::*[@data-slot="slider"][1]').locator('[data-slot=slider-track]');
  const rect = await track.boundingBox();
  assert(rect && rect.width > 24, name + ' needs a usable pointer track');
  const thumb = await slider.boundingBox();
  const y = thumb.y + thumb.height / 2;
  await page.mouse.move(thumb.x + thumb.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.18, y, {steps: 6});
  await page.mouse.up();
  const changed = await slider.getAttribute('aria-valuenow');
  assert.notEqual(changed, value, name + ' must respond to a trusted pointer drag');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), stored), changed);
  const css = await page.evaluate(
   key =>
    document.documentElement.style.getPropertyValue(
     key === 'sombra-glass-blur' ? '--glass-blur' : '--glass-tint-strength'
    ),
   stored
  );
  assert.equal(css, stored === 'sombra-glass-blur' ? changed + 'px' : String(Number(changed) / 100));
  await slider.press('Home');
  assert.equal(await slider.getAttribute('aria-valuenow'), '0');
  await slider.press('End');
  assert.equal(await slider.getAttribute('aria-valuenow'), max);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), stored), max);
  await page.getByRole('button', {name: reset}).click();
  assert.equal(await slider.getAttribute('aria-valuenow'), value);
 }
 const pickerParts = await page
  .locator('[data-appearance-color-picker]')
  .evaluateAll(nodes =>
   nodes.map(node => [...node.querySelectorAll('span, input, button')].map(el => [el.tagName, el.getAttribute('type')]))
  );
 assert.equal(pickerParts.length, 2);
 assert.deepEqual(pickerParts[0], pickerParts[1], 'both fields use the same swatch, HEX input and reset control');
 await glassHex.fill('#00QQ00');
 await glassHex.press('Enter');
 assert.equal(await glassHex.getAttribute('aria-invalid'), 'true');
 assert.equal(await page.getByText('Введите HEX, например #58C7A5.').count(), 1);
 await page.getByRole('button', {name: 'Сбросить цвет стекла'}).click();
 const savedAccent = await page.evaluate(() => localStorage.getItem('sombra-accent'));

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
 await page.getByRole('tab', {name: 'Тема', exact: true}).click();
 await glassHex.waitFor();
 await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 100));
 await glassHex.fill('1188aa');
 assert.equal(await glassHex.inputValue(), '1188aa');
 assert.deepEqual(await applied(), ['#339944', '#339944'], 'HEX also waits before applying glass');
 await page.clock.runFor(180);
 assert.deepEqual(await applied(), ['#1188aa', '#1188aa']);
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra-accent')), savedAccent);
 await accentHex.fill('#9944AA');
 assert.equal(await accentHex.inputValue(), '#9944AA');
 await page.clock.runFor(1020);
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra-accent')), '#9944aa');
 assert.deepEqual(await applied(), ['#1188aa', '#1188aa'], 'editing the accent cannot change the glass');
 await page.getByRole('button', {name: 'Сбросить акцент к цвету оформления'}).evaluate(el => el.click());
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra-accent')), 'default');
 await page.clock.resume();
 await page.reload();
 await page.waitForFunction(
  () => document.documentElement.style.getPropertyValue('--glass-color-custom') === '#1188aa'
 );
 assert.deepEqual(await applied(), ['#1188aa', '#1188aa'], 'the committed color survives reload');

 console.log('PASS: glass draft, trailing application, single writes, reset, closing, and persistence');
} finally {
 await browser.close();
}
