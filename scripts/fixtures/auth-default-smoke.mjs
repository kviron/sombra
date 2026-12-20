/* global document, window */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1498';
const asset = [
 ...(await readFile(new URL('../../src/assets/wallpapers/default/sombra-neutral-default.jpg', import.meta.url)))
];
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
try {
 for (const available of [true, false]) {
  const page = await browser.newPage({reducedMotion: 'reduce'});
  page.setDefaultTimeout(7500);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', route => {
   const url = new URL(route.request().url());
   return url.origin === origin ? route.continue() : route.abort();
  });
  await page.addInitScript(
   ({available, asset}) => {
    globalThis.imageReads = [];
    const namespace = 'https://fixtures.invalid/api';
    const id = 'a'.repeat(32);
    let callbackId = 0;
    localStorage.setItem(
     'sombra.wallpaper.v1.app',
     JSON.stringify({
      mode: 'custom',
      asset: {id, source: 'desktop', mime: 'image/jpeg'}
     })
    );
    localStorage.setItem(
     'sombra.sign-in-wallpaper.owner.v1',
     JSON.stringify({
      scope: JSON.stringify([namespace, 'owner']),
      assetId: id
     })
    );
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
    window.__TAURI_INTERNALS__ = {
     metadata: {currentWindow: {label: 'main'}, currentWebview: {label: 'main', windowLabel: 'main'}},
     transformCallback: () => ++callbackId,
     unregisterCallback() {},
     async invoke(command, args) {
      if (command === 'desktop_accounts')
       return {
        accounts: [
         {id: 'owner', name: 'Owner fixture', email: 'owner@fixtures.invalid', expired: true},
         {id: 'sibling', name: 'Sibling fixture', email: 'sibling@fixtures.invalid', expired: true}
        ],
        activeId: null
       };
      if (command === 'wallpaper_server_namespace') return namespace;
      if (command === 'read_bundled_wallpaper') return available ? new Uint8Array(asset).buffer : null;
      if (command === 'read_wallpaper') {
       globalThis.imageReads.push(args.id);
       if (args.id === id) return new Uint8Array(asset).buffer;
       throw new Error('Unexpected private asset');
      }
      if (command === 'remote_api') return {enabled: false};
      if (command === 'plugin:app|version') return '0.1.64';
      if (command === 'plugin:window|is_maximized') return false;
      return null;
     }
    };
   },
   {available, asset}
  );
  await page.goto(origin);
  const bundled = page.locator('[data-wallpaper-source="bundled"] img');
  const gradient = page.locator('[data-app-background="mesh"]');
  const ownerImage = page.locator('[data-wallpaper-source="sign-in"] img');
  const owner = page.getByRole('button', {name: /Owner fixture/i});
  const sibling = page.getByRole('button', {name: /Sibling fixture/i});
  await owner.waitFor();
  if (available) {
   await bundled.waitFor();
   await page.waitForFunction(image => image.complete && image.naturalWidth === 960, await bundled.elementHandle());
  } else {
   await gradient.waitFor();
   assert.equal(await bundled.count(), 0);
  }
  assert.equal(await ownerImage.count(), 0);
  assert.deepEqual(await page.evaluate(() => globalThis.imageReads), []);
  await sibling.click();
  await sibling.waitFor({state: 'hidden'});
  await (available ? bundled : gradient).waitFor();
  assert.equal(await ownerImage.count(), 0);
  assert.deepEqual(await page.evaluate(() => globalThis.imageReads), []);
  await page.reload();
  await owner.click();
  await ownerImage.waitFor();
  await page.waitForFunction(image => image.complete && image.naturalWidth === 960, await ownerImage.elementHandle());
  assert.deepEqual(await page.evaluate(() => [...new Set(globalThis.imageReads)]), ['a'.repeat(32)]);
  await page.close();
 }
 console.log(
  'PASS actual desktop picker: bundled neutral image, unrelated account isolated, selected known owner, and missing-resource gradient'
 );
} finally {
 await browser.close();
}
