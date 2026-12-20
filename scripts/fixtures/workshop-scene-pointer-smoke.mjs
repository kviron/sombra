import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1492';
const profile = await mkdtemp(path.join(tmpdir(), 'sombra-scene-pointer-'));
const chrome = spawn(
 process.env.CHROME_PATH || 'chromium',
 [
  '--headless',
  '--no-sandbox',
  '--enable-webgl',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--remote-debugging-port=0',
  '--user-data-dir=' + profile,
  origin
 ],
 {stdio: ['ignore', 'ignore', 'pipe']}
);
try {
 const endpoint = await Promise.race([
  new Promise((resolve, reject) => {
   let data = '';
   chrome.stderr.on('data', chunk => {
    data += chunk;
    const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(data);
    if (match) resolve(match[1]);
   });
   chrome.once('exit', reject);
   chrome.once('error', reject);
  }),
  delay(8000).then(() => {
   throw new Error('Chromium did not start');
  })
 ]);
 const {host} = new URL(endpoint);
 const targets = await (await fetch('http://' + host + '/json/list')).json();
 const socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
 await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, {once: true});
  socket.addEventListener('error', reject, {once: true});
 });
 const frames = new Map();
 const waiting = new Map();
 let counter = 0;
 socket.addEventListener('message', ({data}) => {
  const update = JSON.parse(data);
  if (update.method === 'Runtime.executionContextCreated') {
   const ctx = update.params.context;
   if (ctx.auxData?.isDefault) frames.set(ctx.auxData.frameId, ctx.id);
  }
  if (update.id && waiting.has(update.id)) {
   const {resolve, reject} = waiting.get(update.id);
   waiting.delete(update.id);
   if (update.error) reject(Error(update.error.message));
   else resolve(update.result);
  }
 });
 const send = (method, params) =>
  new Promise((resolve, reject) => {
   const id = ++counter;
   waiting.set(id, {resolve, reject});
   socket.send(JSON.stringify({id, method, params}));
  });
 await send('Page.enable');
 await send('Runtime.enable');
 await send('Page.bringToFront');
 await send('Page.navigate', {url: origin + '/scene-pointer-fixture'});
 const tree = await send('Page.getFrameTree');
 const root = tree.frameTree.frame.id;
 const evaluate = async (expression, contextId = frames.get(root)) => {
  const result = await send('Runtime.evaluate', {expression, contextId, awaitPromise: true, returnByValue: true});
  if (result.exceptionDetails)
   throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
 };
 for (let i = 0; i < 80; i++) {
  const ready = await evaluate("location.pathname === '/scene-pointer-fixture' && !!document.body").catch(() => false);
  if (ready) break;
  await delay(50);
 }
 await evaluate(`(async () => {
  const {mountWorkshopScene} = await import('/src/entities/wallpaper/model/scene-frame.ts');
  document.body.innerHTML = '<div id="layer" data-wallpaper-transition="presented" style="position:absolute;inset:0;pointer-events:none"><div id="scene-test" style="width:100%;height:100%"></div></div><div data-wallpaper-click-surface style="position:absolute;inset:0"><button style="position:absolute;left:200px;top:200px;width:80px;height:40px">UI</button></div>';
  const entries = {
   'scene.json': {general:{clearcolor:'0 0 0', orthogonalprojection:{width:320,height:180}},
    objects:[{id:1,name:'Particles',origin:'160 90 0',angles:'0 0 0',scale:'1 1 1',particle:'particles/input.json',visible:true}]},
   'particles/input.json':{blending:'additive',maxcount:18,starttime:1,emitter:[{name:'boxrandom',distancemax:'90 48 0',rate:11}],
    initializer:[{name:'lifetimerandom',min:2,max:4},{name:'sizerandom',min:9,max:17}],
    operator:[{name:'movement',drag:0}],renderer:[{name:'sprite'}]}
  };
  window.testScene = mountWorkshopScene(document.getElementById('scene-test'), async name =>
    entries[name] ? new TextEncoder().encode(JSON.stringify(entries[name])).buffer : new ArrayBuffer(0), () => {});
  await window.testScene.ready;
 })()`);
 const child = [...frames].find(([id]) => id !== root)?.[1];
 assert(child, 'isolated scene context');
 // Read the pinned WebWallGL diagnostic inside this synthetic child only.
 const stats = () => evaluate('window.__pointerStats()', child);
 const mouse = (type, x, y, buttons = 0) =>
  send('Input.dispatchMouseEvent', {
   type,
   x,
   y,
   button: type === 'mouseMoved' ? 'none' : 'left',
   buttons,
   clickCount: 1
  });
 await mouse('mouseMoved', 60, 120);
 await delay(80);
 const start = await stats();
 assert(start.normalized.u > 0 && start.normalized.u < 0.2 && start.normalized.v > 0 && start.normalized.v < 0.4);
 await mouse('mousePressed', 60, 120, 1);
 await delay(80);
 assert.equal((await stats()).leftDown, true);
 await mouse('mouseReleased', 220, 210);
 await delay(80);
 assert.equal((await stats()).leftDown, false, 'release over normal UI clears the scene held state');
 assert.equal(await evaluate('document.elementFromPoint(220, 210)?.tagName'), 'BUTTON');
 const counts = (await stats()).counts;
 await mouse('mousePressed', 220, 210, 1);
 await mouse('mouseReleased', 220, 210);
 await delay(80);
 assert.equal((await stats()).counts.down, counts.down, 'app button delivers no input to wallpaper');
 await mouse('mousePressed', 62, 122, 1);
 await delay(60);
 assert.equal((await stats()).leftDown, true);
 await evaluate('window.testScene.setPaused(true)');
 await delay(80);
 assert.equal((await stats()).leftDown, false, 'pause clears left state');
 await mouse('mouseReleased', 62, 122);
 await evaluate(
  'window.testScene.setPaused(false); document.getElementById("layer").dataset.wallpaperTransition="previous"'
 );
 const before = (await stats()).counts.move;
 await mouse('mouseMoved', 77, 140);
 await delay(80);
 assert.equal((await stats()).counts.move, before, 'previous layer receives no coordinates');
 await evaluate('window.testScene.dispose()');
 socket.close();
 console.log('PASS isolated Scene movement, left press, UI release, pause and transition');
} finally {
 chrome.kill();
 await new Promise(resolve => chrome.once('close', resolve));
 await rm(profile, {recursive: true, force: true});
}
