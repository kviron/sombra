/* global window, document, getComputedStyle */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const realHelper = process.env.WORKSHOP_WEB_HELPER_EXE;
const work = realHelper ? mkdtempSync(path.join(tmpdir(), 'sombra-web-catalog-fixture-')) : undefined;
const children = new Map();
async function closeChild({child, closed}) {
 if (!child.stdin.destroyed) child.stdin.end('stop\n');
 if (!(await Promise.race([closed.then(() => true), delay(4000, false, {ref: false})]))) {
  child.kill();
  await closed;
 }
}
const packageFor = (id, incomplete = false) =>
 'SOMBRA-WEB/1\n' +
 JSON.stringify({
  version: 1,
  styles: [],
  images: [],
  scripts_unavailable: incomplete,
  html:
   '<style>body{margin:0}canvas{width:100vw;height:100vh}</style><canvas width="96" height="64"></canvas><script src="js/paint.js"></script>',
  scripts: [
   {
    name: 'js/paint.js',
    text:
     'wallpaperRegisterAudioListener(bins=>{if(bins.length!==128 || bins.some(Boolean))throw Error(\'Not silent\');const gl=document.querySelector("canvas").getContext("webgl");if(gl){let phase=0;setInterval(()=>{phase=(phase+1)%64;gl.clearColor(phase/64,0.25,0.75,1);gl.clear(gl.COLOR_BUFFER_BIT)},40);}});'
   }
  ]
 });
async function control(command, args) {
 if (command === 'start_web_wallpaper_runtime') {
  const token = randomUUID();
  const file = path.join(work, token + '.bin');
  writeFileSync(file, packageFor(args.id, args.id.startsWith('d')));
  const child = spawn(realHelper, ['--supervise', file, '96', '64'], {
   windowsHide: true,
   stdio: ['pipe', 'pipe', 'ignore']
  });
  child.stdin.on('error', () => {});
  let result,
   packet = Buffer.alloc(0);
  child.stdout.on('data', chunk => {
   packet = Buffer.concat([packet, chunk]);
   if (packet.length >= 4 && packet.length >= 4 + packet.readUInt32LE(0)) {
    const end = 4 + packet.readUInt32LE(0);
    const bytes = packet.subarray(4, end);
    packet = packet.subarray(end);
    result?.resolve([...bytes]);
    result = undefined;
   }
  });
  const closed = once(child, 'close');
  closed.then(() => {
   result?.reject(new Error('Test helper refused project.'));
   children.delete(token);
  });
  children.set(token, {
   child,
   closed,
   next: pointer => {
    if (result) throw new Error('Overlapping frame');
    return new Promise((resolve, reject) => {
     result = {resolve, reject};
     child.stdin.write(pointer ? 'frame ' + pointer.x + ' ' + pointer.y + '\n' : 'frame\n');
    });
   }
  });
  return token;
 }
 const active = children.get(args.token);
 if (command === 'stop_web_wallpaper_runtime') {
  if (active) await closeChild(active);
 } else if (command === 'pause_web_wallpaper_runtime') {
  active?.child.stdin.write(args.paused ? 'pause\n' : 'resume\n');
 } else if (command === 'read_web_wallpaper_frame') {
  if (!active) throw new Error('Test helper not running.');
  return active.next(args.pointer);
 }
}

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
  animation: getComputedStyle(el).animationName,
  color: getComputedStyle(el).color,
  elapsed: Number(el.getAnimations()[0].currentTime),
  origin: window.origin
 }));
 assert.equal(computed.animation, 'orbit');
 assert.equal(computed.color, 'rgb(8, 77, 132)');
 assert.equal(computed.origin, 'null');
 await page.waitForTimeout(100);
 assert.ok((await orbit.evaluate(el => Number(el.getAnimations()[0].currentTime))) > computed.elapsed);
 assert.ok(
  await frame
   .locator('img[alt=local]')
   .evaluate(el => el.src.startsWith('data:image/png;base64,') && el.naturalWidth === 1)
 );
 assert.equal(await frame.locator('img[alt=remote], link, meta[http-equiv=refresh], script[src]').count(), 0);
 assert.equal(await frame.locator('script').count(), 1, 'only trusted playback code is generated');
 assert.equal(await page.locator('[data-wallpaper-web]').getAttribute('sandbox'), 'allow-scripts');
 await page.evaluate(() => window.dispatchEvent(new Event('blur')));
 await page.waitForFunction(() => !!document.querySelector('[data-wallpaper-web]'));
 const playback = () =>
  orbit.evaluate(el => ({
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
 if (realHelper) await catalog.exposeFunction('nativeWebTestProtocol', control);
 await catalog.addInitScript(useReal => {
  if (window !== window.top) return;
  const mime = 'application/x-sombra-workshop-web+json';
  const items = [
   {id: '8001', title: 'CSS Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8002', title: 'Script Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8003', title: 'Missing CSS Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8004', title: 'Broken Script Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8005', title: 'Mismatched Nested Web Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8006', title: 'Mismatched Web Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8007', title: 'Incomplete Web Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8008', title: 'Encoded Web Wallpaper', kind: 'web', importKind: 'web', tags: []},
   {id: '8009', title: 'Unavailable Script Wallpaper', kind: 'web', importKind: 'web', tags: []}
  ];
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', '0', '1', '2'].map(letter => letter.repeat(32));
  globalThis.isTauri = true;
  globalThis.webWallpaperCalls = [];
  window.__TAURI_INTERNALS__ = {
   async invoke(command, args) {
    globalThis.webWallpaperCalls.push([command, args?.id, args?.pointer]);
    if (command === 'read_wallpaper_catalog') return {folder: 'synthetic', items, limited: false, external: false};
    if (command === 'import_wallpaper_catalog')
     return {id: ids[items.findIndex(item => item.id === args.id)], mime, source: 'desktop'};
    if (command === 'read_wallpaper') {
     const script = args.id === ids[1] || args.id === ids[3];
     const html =
      args.id === ids[0]
       ? '<main class="test">Real catalog CSS</main>'
       : script
         ? '<script src="paint.js"></script>'
         : args.id === ids[4] || args.id === ids[6]
           ? '<script src="js/visualizer.js"></script>'
           : args.id === ids[5]
             ? '<script src="Paint.js"></script>'
             : args.id === ids[7]
               ? '<script src="%70aint.js"></script>'
               : args.id === ids[8]
                 ? '<canvas></canvas><script>/* Inline runtime required */</script>'
                 : '<link rel="stylesheet" href="missing.css"><main>Missing CSS cannot replace active wallpaper</main>';
     const scripts =
      script || args.id === ids[5] || args.id === ids[7]
       ? [{name: 'paint.js', text: '// Native fixture'}]
       : args.id === ids[4]
         ? [{name: 'js/Visualizer.js', text: '// Deliberately not the referenced ordinal route'}]
         : [];
     return new TextEncoder().encode(
      'SOMBRA-WEB/1' +
       String.fromCharCode(10) +
       JSON.stringify({version: 1, html, styles: [], images: [], scripts, scripts_unavailable: args.id === ids[8]})
     ).buffer;
    }
    if (command === 'remove_wallpaper') return undefined;
    if (
     ['_start', '_read', '_pause', '_stop'].some(prefix => command.startsWith(prefix.slice(1))) &&
     command.includes('web_wallpaper')
    ) {
     if (!useReal) throw new Error('Этот веб-проект требует JavaScript');
     const result = await globalThis.nativeWebTestProtocol(command, args);
     return command.startsWith('read') ? Uint8Array.from(result).buffer : result;
    }
    throw new Error('Unexpected mocked command: ' + command);
   }
  };
 }, !!realHelper);
 await catalog.goto(fixture + '?catalog');
 const picker = catalog.getByRole('button', {name: 'Выбрать фон'});
 const dialog = catalog.getByRole('dialog');
 await picker.click();
 await dialog.getByRole('button', {name: 'Установить: CSS Wallpaper'}).click();
 const applied = catalog.frameLocator('[data-wallpaper-transition=presented] [data-wallpaper-web]').locator('.test');
 await applied.waitFor({state: 'attached'});
 assert.equal(await dialog.isVisible(), true);
 for (const [title, id] of [
  ['Mismatched Nested Web Wallpaper', 'e'],
  ['Mismatched Web Wallpaper', 'f'],
  ['Incomplete Web Wallpaper', '0'],
  ['Encoded Web Wallpaper', '1'],
  ['Unavailable Script Wallpaper', '2']
 ]) {
  await dialog.getByRole('button', {name: 'Установить: ' + title, exact: true}).click();
  await catalog.waitForFunction(
   id =>
    globalThis.webWallpaperCalls.some(
     ([command, assetId]) => command === 'remove_wallpaper' && assetId === id.repeat(32)
    ),
   id
  );
  await catalog.getByText('Не удалось открыть локальные файлы веб-обоев. Текущий фон не изменён.').waitFor();
  assert.equal(await applied.textContent(), 'Real catalog CSS');
 }
 assert.equal(
  await catalog.evaluate(() =>
   globalThis.webWallpaperCalls.some(([command]) => command === 'start_web_wallpaper_runtime')
  ),
  false,
  'incomplete project does not start a renderer or replace the selected wallpaper'
 );
 await dialog.getByRole('button', {name: 'Установить: Script Wallpaper'}).click();
 if (realHelper) {
  const rendered = catalog.locator('[data-wallpaper-transition=presented] [data-wallpaper-web-runtime]');
  await rendered.waitFor({state: 'attached', timeout: 20000});
  const pixel = () =>
   rendered.evaluate(image => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
   });
  const first = await pixel();
  assert.equal(first[3], 255);
  await rendered.evaluate(async image => {
   const initial = image.src;
   for (let i = 0; i < 120 && image.src === initial; i++) await new Promise(window.requestAnimationFrame);
   await image.decode();
  });
  let moved = false;
  for (let i = 0; i < 8 && !moved; i++) {
   await catalog.waitForTimeout(120);
   const next = await pixel();
   moved = next[0] !== first[0] && next[1] > 20 && next[2] > 100;
  }
  assert(moved, 'normal single-click Apply presented actual changing WebGL pixels');
  assert.equal(await dialog.isVisible(), true);
  await catalog.mouse.move(300, 200);
  assert.equal(await catalog.evaluate(() => globalThis.webWallpaperCalls.some(([, , pointer]) => !!pointer)), false);
  await catalog.keyboard.press('Escape');
  await dialog.waitFor({state: 'hidden'});
  await catalog.mouse.move(500, 360);
  await catalog.waitForFunction(() =>
   globalThis.webWallpaperCalls.some(([, , p]) => p && p.x > 400 && p.x < 600 && p.y > 400 && p.y < 600)
  );
  await picker.click();
  await dialog.getByRole('button', {name: 'Установить: Broken Script Wallpaper', exact: true}).click();
  await catalog.waitForFunction(() =>
   globalThis.webWallpaperCalls.some(([command, id]) => command === 'remove_wallpaper' && id === 'd'.repeat(32))
  );
  assert.equal(await rendered.count(), 1, 'failed helper leaves previous WebGL source');
  await catalog.close();
  console.log(
   'Single-click catalog Apply with real isolated helper frames and rejected playback preserves the previous selection: PASS'
  );
 } else {
  await catalog.waitForFunction(() =>
   globalThis.webWallpaperCalls.some(([command, id]) => command === 'remove_wallpaper' && id === 'b'.repeat(32))
  );
  assert.equal(await applied.textContent(), 'Real catalog CSS');
  assert.ok(
   await catalog.evaluate(() =>
    globalThis.webWallpaperCalls.some(([command, id]) => command === 'remove_wallpaper' && id === 'b'.repeat(32))
   )
  );
  await dialog.getByRole('button', {name: 'Установить: Missing CSS Wallpaper', exact: true}).click();
  await catalog.waitForFunction(() =>
   globalThis.webWallpaperCalls.some(([command, id]) => command === 'remove_wallpaper' && id === 'c'.repeat(32))
  );
  assert.equal(await applied.textContent(), 'Real catalog CSS');
 }
 await page.emulateMedia({reducedMotion: 'reduce'});
 await page.goto(fixture);
 const paused = page.frameLocator('[data-wallpaper-web]').locator('.orbit');
 await paused.waitFor({state: 'attached'});
 assert.equal(await paused.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
 assert.deepEqual(requests, []);
 console.log(
  'Staged catalog Apply, prior wallpaper retention, CSS animation, offline sandbox, and reduced motion: PASS'
 );
} finally {
 await browser.close();
 for (const child of [...children.values()]) await closeChild(child);
 if (work) rmSync(work, {recursive: true, force: true});
}
