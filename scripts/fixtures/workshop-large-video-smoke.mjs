/* global document */
import assert from 'node:assert/strict';
import {readFile, stat, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {basename, isAbsolute, join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

// Start workshop_video::tests::chromium_synthetic_workshop_media with --ignored.
// Use a disposable synthetic MP4 (e.g. FFmpeg testsrc2 + -moov_size 550000000)
// whose real encoded video samples are beyond the previous gate.
const root = process.env.SOMBRA_WORKSHOP_VIDEO_FIXTURE;
assert(root && isAbsolute(root) && basename(root) === 'synthetic-video-fixture');
const minimum = 512 * 1024 ** 2;
const media = await stat(join(root, 'synthetic-fixture.mp4'));
assert(media.isFile() && media.size > minimum);
let ticket;
for (let i = 0; i < 900 && !ticket; i++) {
 try {
  ticket = JSON.parse(await readFile(join(root, 'ticket.json'), 'utf8'));
 } catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  await sleep(200);
 }
}
assert(ticket, 'native test did not grant a stream ticket');
const url = new URL(ticket.url);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.protocol, 'http:');
assert.equal(url.pathname, '/video/' + ticket.token);
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
let browser;
try {
 browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
 const page = await browser.newPage();
 const lateRange = page.waitForResponse(
  response => {
   const range = response.headers()['content-range'];
   return (
    response.url() === url.href && response.status() === 206 && Number(/^bytes (\d+)-/.exec(range || '')?.[1]) > minimum
   );
  },
  {timeout: 30_000}
 );
 await Promise.all([
  lateRange,
  (async () => {
   await page.goto(url.href, {waitUntil: 'commit'});
   await page.locator('video').waitFor({state: 'attached'});
   await page.evaluate(async () => {
    const video = document.querySelector('video');
    function wait(name) {
     return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Media timeout: ' + name)), 15_000);
      video.addEventListener(
       name,
       () => {
        clearTimeout(timer);
        resolve();
       },
       {once: true}
      );
      video.addEventListener(
       'error',
       () => {
        clearTimeout(timer);
        reject(new Error(video.error?.message || 'Media decode error'));
       },
       {once: true}
      );
     });
    }
    if (video.readyState < 2) await wait('loadeddata');
    video.pause();
    video.currentTime = 0;
    if (video.seeking) await wait('seeked');
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const pixels = () => {
     ctx.drawImage(video, 0, 0);
     return Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    };
    if (!canvas.width || !canvas.height || video.duration < 1.5) throw new Error('Invalid video fixture');
    const before = pixels();
    const second = wait('seeked');
    video.currentTime = 1.25;
    await second;
    if (pixels().every((value, index) => value === before[index])) throw new Error('Second frame did not change');
   });
  })()
 ]);
 const end = await page.request.get(url.href, {headers: {Range: 'bytes=-4'}});
 assert.equal(end.status(), 206);
 assert.equal(end.headers()['content-range'], 'bytes ' + (media.size - 4) + '-' + (media.size - 1) + '/' + media.size);
 assert.equal((await end.body()).length, 4);
 console.log('PASS live video frames and byte ranges beyond 512 MiB');
} finally {
 await browser?.close();
 await writeFile(join(root, 'done'), '');
}
