/* global document, getComputedStyle */
/* PLAYWRIGHT_PATH=/path/to/playwright CHROME_PATH=/path/to/chromium SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/settings-rail-accent-smoke.mjs */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const me = {id: 'settings-accent-user', username: 'test-owner', name: 'Акцент', bio: ''};
const state = {me, users: [me], groups: [], dialogs: [], friends: [], stickers: [], bots: [], messages: []};
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});

function contrast(a, b) {
 function relative([r, g, b]) {
  const linear = value => {
   const channel = value / 255;
   return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
 }
 const lum = [relative(a), relative(b)].sort((x, y) => y - x);
 return (lum[0] + 0.05) / (lum[1] + 0.05);
}

function styleOf(locator) {
 return locator.evaluate(el => {
  const computed = getComputedStyle(el);
  const marker = getComputedStyle(el, '::before');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  function rgb(css) {
   ctx.clearRect(0, 0, 1, 1);
   ctx.fillStyle = css;
   ctx.fillRect(0, 0, 1, 1);
   return [...ctx.getImageData(0, 0, 1, 1).data];
  }
  return {
   foreground: rgb(computed.color),
   background: rgb(computed.backgroundColor),
   marker: rgb(marker.backgroundColor),
   mark: marker.content !== 'none' && marker.width === '2px',
   focused: el.matches(':focus-visible'),
   focusRing: computed.boxShadow !== 'none'
  };
 });
}

try {
 for (const colorScheme of ['dark', 'light']) {
  const page = await browser.newPage({viewport: {width: 1380, height: 920}, colorScheme, reducedMotion: 'reduce'});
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
  const nav = page.getByRole('navigation', {name: 'Настройки учётной записи', exact: true});
  const appearance = nav.getByRole('button', {name: 'Внешний вид', exact: true});
  const voice = nav.getByRole('button', {name: 'Голос и видео', exact: true});
  const shortcuts = nav.getByRole('button', {name: 'Горячие клавиши', exact: true});
  const overlay = nav.getByRole('button', {name: 'Оверлей', exact: true});
  const input = page.getByRole('textbox', {name: 'HEX акцентного цвета', exact: true});
  await appearance.click();
  await page.getByRole('button', {name: 'Сбросить акцент к цвету оформления', exact: true}).click();
  await page.waitForFunction(() => document.documentElement.dataset.accent === 'default');
  assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), colorScheme === 'dark');
  await overlay.hover();
  const original = await styleOf(appearance);
  const defaultHover = await styleOf(overlay);
  assert.notDeepEqual(original.background, defaultHover.background);
  assert.ok(original.mark);
  assert.ok(contrast(original.foreground, original.background) >= 4.5);

  const states = [];
  for (const {color, axis, other} of [
   {color: '#ec245c', axis: 0, other: 2},
   {color: '#246cf7', axis: 2, other: 0}
  ]) {
   await appearance.click();
   await input.fill(color);
   await input.press('Enter');
   await page.waitForFunction(
    color => document.documentElement.style.getPropertyValue('--sombra-accent-color') === color,
    color
   );
   const live = await styleOf(appearance);
   assert.notDeepEqual(live.background, original.background, 'accent updates the selected row while editing');
   await voice.click();
   await overlay.hover();
   const active = await styleOf(voice);
   const hovering = await styleOf(overlay);
   const idle = await styleOf(shortcuts);
   assert.equal(await voice.getAttribute('aria-current'), 'page');
   assert.equal(await overlay.getAttribute('aria-current'), null);
   assert.ok(active.mark && !hovering.mark);
   assert.equal(idle.background[3], 0, 'idle row stays transparent');
   assert.ok(
    active.background[axis] - active.background[other] > hovering.background[axis] - hovering.background[other]
   );
   assert.ok(
    hovering.background[axis] - hovering.background[other] >= 12,
    'hover takes visible color from the chosen accent'
   );
   assert.ok(contrast(active.foreground, active.background) >= 4.5);
   assert.ok(contrast(hovering.foreground, hovering.background) >= 4.5);
   await voice.focus();
   await page.keyboard.press('Tab');
   const focused = await styleOf(shortcuts);
   assert.ok(focused.focused && focused.focusRing, 'keyboard focus is still visible independently of selection');
   assert.equal(await voice.getAttribute('aria-current'), 'page');
   states.push({hover: hovering.background, active: active.background});
  }
  assert.notDeepEqual(states[0], states[1], 'both selected and hovered states follow the actual new accent');
  await appearance.click();
  const sameAsRail = await nav.evaluate(el => {
   const canvas = document.createElement('canvas');
   canvas.width = canvas.height = 1;
   const ctx = canvas.getContext('2d');
   ctx.fillStyle = getComputedStyle(el).getPropertyValue('--sidebar');
   ctx.fillRect(0, 0, 1, 1);
   return (
    '#' +
    [...ctx.getImageData(0, 0, 1, 1).data]
     .slice(0, 3)
     .map(v => v.toString(16).padStart(2, '0'))
     .join('')
   );
  });
  await input.fill(sameAsRail);
  await input.press('Enter');
  await page.waitForFunction(
   color => document.documentElement.style.getPropertyValue('--sombra-accent-color') === color,
   sameAsRail
  );
  await overlay.hover();
  const mutedHover = await styleOf(overlay);
  const mutedSelected = await styleOf(appearance);
  assert.notDeepEqual(
   mutedHover.background,
   mutedSelected.background,
   'nearly identical custom accent still has distinct states'
  );
  assert.ok(mutedSelected.mark && contrast(mutedSelected.foreground, mutedSelected.background) >= 4.5);
  console.log(
   `PASS ${colorScheme}: default and two live custom accents, clear hover/selected cue, contrast and keyboard focus`
  );
  await page.close();
 }
} finally {
 await browser.close();
}
