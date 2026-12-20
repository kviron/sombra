/* global document, window */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});
try {
 const page = await browser.newPage();
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/transport-fixture')
   return route.fulfill({body: '<!doctype html><meta charset="utf-8">', contentType: 'text/html'});
  return route.continue();
 });
 await page.goto(origin + '/transport-fixture');
 const result = await page.evaluate(async () => {
  const eventTarget = new EventTarget();
  let released = 0;
  let revoked = 0;
  let releaseFails = false;
  let nextPng;
  let finishLatePng;
  const acknowledgements = [];
  const requests = [];
  let idleNext = false;
  window.chrome ??= {};
  window.chrome.webview = {
   addEventListener: (...args) => eventTarget.addEventListener(...args),
   removeEventListener: (...args) => eventTarget.removeEventListener(...args),
   releaseBuffer: () => {
    if (releaseFails) throw new Error('injected release failure');
    released++;
   }
  };
  window.__TAURI_INTERNALS__ = {
   invoke: async (name, args) => {
    if (name === 'read_web_wallpaper_wgc') {
     requests.push([args.seq, args.frameRate]);
     if (idleNext) {
      idleNext = false;
      return {idle: true};
     }
     return null;
    }
    if (name === 'ack_web_wallpaper_wgc') acknowledgements.push([args.seq, released]);
    if (name === 'read_web_wallpaper_frame') {
     if (args.token === 'late-png')
      return new Promise(resolve => {
       finishLatePng = resolve;
      });
     return nextPng;
    }
   }
  };
  const emit = (token, sequence, width, height, size) =>
   eventTarget.dispatchEvent(
    Object.assign(new Event('sharedbufferreceived'), {
     additionalData: {kind: 'sombra-wallpaper-rgba', token, sequence, width, height},
     getBuffer: () => new Uint8ClampedArray(size).fill(255).buffer
    })
   );
  const outcome = promise =>
   promise.then(
    () => 'ok',
    reason => reason.message
   );
  const {createWgcFrameTransport, createPngFrameTransport} =
   await import('/src/entities/wallpaper/model/web-frame-transport.ts');
  const canvas = document.createElement('canvas');
  const raw = createWgcFrameTransport('active', canvas);
  const paint = raw.draw();
  const overlap = await outcome(raw.draw());
  emit('foreign', 0, 4, 4, 64);
  emit('active', 99, 4, 4, 64);
  emit('active', 0, 4, 4, 64);
  await paint;
  const pixel = canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3];
  idleNext = true;
  const idle = await raw.draw(undefined, true, 0);
  const resumed = raw.draw(undefined, false, 30);
  emit('active', 1, 4, 4, 64);
  await resumed;
  const pending = outcome(raw.draw());
  raw.dispose();
  emit('active', 2, 8, 8, 256);
  const stopped = await pending;
  const malformed = createWgcFrameTransport('malformed', document.createElement('canvas'));
  const invalid = outcome(malformed.draw());
  emit('malformed', 0, 4, 4, 8);
  const badSize = await invalid;
  malformed.dispose();
  const stuck = createWgcFrameTransport('stuck', document.createElement('canvas'));
  releaseFails = true;
  const stuckFrame = outcome(stuck.draw());
  emit('stuck', 0, 4, 4, 64);
  const badRelease = await stuckFrame;
  stuck.dispose();
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = url => {
   revoked++;
   return originalRevoke(url);
  };
  const image = document.createElement('img');
  const png = createPngFrameTransport('legacy', image);
  nextPng = await (await fetch(canvas.toDataURL('image/png'))).arrayBuffer();
  await png.draw();
  const decoded = png.extent();
  const lateImage = document.createElement('img');
  const latePng = createPngFrameTransport('late-png', lateImage);
  const late = latePng.draw();
  const overlapPng = await outcome(latePng.draw());
  latePng.dispose();
  finishLatePng(nextPng);
  await late;
  const latePngCleared = !lateImage.hasAttribute('src');
  nextPng = new Uint8Array([0]).buffer;
  const badPng = await outcome(png.draw());
  png.dispose();
  return {
   acknowledgements,
   requests,
   idle,
   released,
   revoked,
   stopped,
   badSize,
   badRelease,
   overlap,
   overlapPng,
   latePngCleared,
   decoded,
   badPng,
   pixel,
   extent: raw.extent(),
   pngCleared: !image.hasAttribute('src')
  };
 });
 assert.deepEqual(result.acknowledgements, [
  [0, 2],
  [1, 3]
 ]);
 assert.deepEqual(result.requests.slice(1, 3), [
  [1, 0],
  [1, 30]
 ]);
 assert.deepEqual(result.idle, {idle: true});
 assert.equal(result.released, 4);
 assert.equal(result.revoked, 2);
 assert.match(result.stopped, /отменён/);
 assert.match(result.badSize, /неожиданного размера/);
 assert.match(result.badRelease, /освободить кадр/);
 assert.match(result.overlap, /уже обрабатывается/);
 assert.match(result.overlapPng, /уже обрабатывается/);
 assert.equal(result.latePngCleared, true);
 assert.match(result.badPng, /декодировать/);
 assert.deepEqual(result.extent, {width: 4, height: 4});
 assert.deepEqual(result.decoded, {width: 4, height: 4});
 assert.equal(result.pngCleared, true);
 assert.equal(result.pixel, 255);
 console.log(
  'PASS isolated Web transport adapters: scoped buffer/ack, stopped frame, malformed RGBA, PNG decode and URL cleanup'
 );
} finally {
 await browser.close();
}
