/* global window, document, getComputedStyle */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = process.env.PLAYWRIGHT_MODULE
 ? require(path.resolve(process.env.PLAYWRIGHT_MODULE))
 : require('playwright');
const browser = await chromium.launch({
 executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
 headless: true
});
const base = process.env.WORKSHOP_WEB_TEST_ORIGIN ?? 'http://localhost:5173';
const fixture = base + '/scripts/fixtures/workshop-web.html';
try {
 const page = await browser.newPage();
 page.on('pageerror', error => console.error(error));
 const requests = [];
 page.on('request', request => {
  if (request.url().includes('web-fixture-not-allowed')) requests.push(request.url());
 });
 await page.goto(fixture + '?pause');
 const frame = page.frameLocator('[data-wallpaper-web]');
 const orbit = frame.locator('.orbit');
 await orbit.waitFor({state: 'attached'});
 await orbit.evaluate(async el => {
  for (let frame = 0; frame < 60 && !el.getAnimations().length; frame++)
   await new Promise(resolve => window.requestAnimationFrame(resolve));
 });
 const computed = await orbit.evaluate(el => ({
  animation: getComputedStyle(el).animationName, color: getComputedStyle(el).color,
  elapsed: Number(el.getAnimations()[0].currentTime), origin: window.origin
 }));
 assert.equal(computed.animation, 'orbit');
 assert.equal(computed.color, 'rgb(8, 77, 132)');
 assert.equal(computed.origin, 'null');
 await page.waitForTimeout(100);
 assert.ok(await orbit.evaluate(el => Number(el.getAnimations()[0].currentTime)) > computed.elapsed);
 assert.ok(await frame.locator('img[alt=local]').evaluate(el => el.src.startsWith('data:image/png;base64,') && el.naturalWidth === 1));
 assert.equal(await frame.locator('img[alt=remote], link, meta[http-equiv=refresh], script[src]').count(), 0);
 assert.equal(await frame.locator('script').count(), 1, 'only trusted playback code is generated');
 assert.equal(await page.locator('[data-wallpaper-web]').getAttribute('sandbox'), 'allow-scripts');
 await page.evaluate(() => window.dispatchEvent(new Event('blur')));
 await page.waitForFunction(() => !!document.querySelector('[data-wallpaper-web]'));
 const playback = () => orbit.evaluate(el => ({
  state: getComputedStyle(el).animationPlayState,
  time: Number(el.getAnimations()[0].currentTime)
 }));
 await page.waitForTimeout(100);
 const stopped = await playback();
 assert.equal(stopped.state, 'paused');
 await page.waitForTimeout(100);
 assert.equal((await playback()).time, stopped.time);
 await page.bringToFront();
 await page.evaluate(() => window.dispatchEvent(new Event('focus')));
 await page.waitForTimeout(160);
 const resumed = await playback();
 assert.equal(resumed.state, 'running');
 assert(resumed.time > stopped.time, 'focus resumes the existing animation without restarting the iframe');
 assert.ok(await page.locator('[data-wallpaper-web]').evaluate(el => el.contentDocument === null));
 for (const invalid of ['script', 'missing', 'unsupported']) {
  await page.goto(fixture + '?' + invalid);
  await page.locator('[data-wallpaper-failed=true]').waitFor({state: 'attached'});
  assert.equal(await page.locator('[data-wallpaper-web]').count(), 0);
 }

 const catalog = await browser.newPage({viewport: {width: 1000, height: 720}});
 await catalog.addInitScript(() => {
  if (window !== window.top) return;
  const mime = 'application/x-sombra-workshop-web+json';
  const items = [
   {id: '8001', title: 'CSS Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8002', title: 'Script Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8003', title: 'Missing CSS Wallpaper', kind: 'web', importKind: 'web', tags: []}
  ];
  const ids = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32)];
  globalThis.isTauri = true;
  globalThis.webWallpaperCalls = [];
  window.__TAURI_INTERNALS__ = {async invoke(command, args) {
   globalThis.webWallpaperCalls.push([command, args?.id]);
   if (command === 'read_wallpaper_catalog') return {folder: 'synthetic', items, limited: false, external: false};
   if (command === 'import_wallpaper_catalog')
    return {id: ids[items.findIndex(item => item.id === args.id)], mime, source: 'desktop'};
   if (command === 'read_wallpaper') {
    const html = args.id === ids[0] ? '<main class="test">Real catalog CSS</main>' : args.id === ids[1] ? '<script src="/never.js"></script>' : '<link rel="stylesheet" href="missing.css"><main>Missing CSS cannot replace active wallpaper</main>';
    return new TextEncoder().encode('SOMBRA-WEB/1' + String.fromCharCode(10) + JSON.stringify({version: 1, html, styles: [], images: []})).buffer;
   }
   if (command === 'remove_wallpaper') return undefined;
   throw new Error('Unexpected mocked command: ' + command);
  }};
 });
 await catalog.goto(fixture + '?catalog');
 const picker = catalog.getByRole('button', {name: 'Выбрать фон'});
 const dialog = catalog.getByRole('dialog');
 await picker.click();
 await dialog.getByRole('button', {name: 'Установить: CSS Wallpaper'}).click();
 const applied = catalog.frameLocator('[data-wallpaper-transition=presented] [data-wallpaper-web]').locator('.test');
 await applied.waitFor({state: 'attached'});
 assert.equal(await dialog.isVisible(), true);
 await dialog.getByRole('button', {name: 'Установить: Script Wallpaper'}).click();
 await dialog.getByText('Этот веб-проект требует JavaScript', {exact: false}).waitFor();
 assert.equal(await applied.textContent(), 'Real catalog CSS');
 assert.ok(await catalog.evaluate(() => globalThis.webWallpaperCalls.some(
  ([command, id]) => command === 'remove_wallpaper' && id === 'b'.repeat(32)
 )));
 await dialog.getByRole('button', {name: 'Установить: Missing CSS Wallpaper', exact: true}).click();
 await catalog.waitForFunction(() => globalThis.webWallpaperCalls.some(
  ([command, id]) => command === 'remove_wallpaper' && id === 'c'.repeat(32)
 ));
 assert.equal(await applied.textContent(), 'Real catalog CSS');
 await page.emulateMedia({reducedMotion: 'reduce'});
 await page.goto(fixture);
 const paused = page.frameLocator('[data-wallpaper-web]').locator('.orbit');
 await paused.waitFor({state: 'attached'});
 assert.equal(await paused.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
 assert.deepEqual(requests, []);
 console.log('Staged catalog Apply, prior wallpaper retention, CSS animation, offline sandbox, and reduced motion: PASS');
} finally {
 await browser.close();
}
