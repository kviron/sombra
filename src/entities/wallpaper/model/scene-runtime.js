/* global document, window, parent, WebWallGL */
// This script is delivered only inside the opaque-origin frame; it has no app IPC,
// application storage, host filesystem or network access.
// WebWallGL 3.3.0 probes the denied CacheStorage getter before its try/catch.
// Mark the API absent so WebWallGL takes its own per-frame memory-only path.
Object.defineProperty(window, 'caches', {value: undefined, configurable: false, writable: false});
let loaded = false;
let drewFirstFrame = false;
let scene;
let paused = false;
const send = type => parent.postMessage({type}, '*');
window.addEventListener('message', async event => {
 if (event.source !== parent || !event.data) return;
 const {type, bytes, fps} = event.data;
 if (type === 'pause' || type === 'resume') {
  paused = type === 'pause';
  if (!drewFirstFrame) return;
  if (paused) scene?.pause();
  else scene?.resume();
  return;
 }
 if (
  type !== 'load' ||
  loaded ||
  !(bytes instanceof ArrayBuffer) ||
  !bytes.byteLength ||
  bytes.byteLength > 16 * 1024 * 1024
 )
  return;
 loaded = true;
 try {
  scene = WebWallGL.createScene(document.querySelector('#scene'), {
   fit: 'cover',
   fps: [15, 30, 60].includes(fps) ? fps : 30,
   scripts: false,
   localAssets: 'off',
   renderDpr: 1,
   volume: 0,
   pointer: null,
   // The opaque sandbox deliberately does not have CacheStorage access.
   bake: false,
   autoQuality: false
  });
  scene.on('error', () => {
   if (drewFirstFrame) send('failed');
  });
  await scene.load(WebWallGL.bytesSource(new Uint8Array(bytes), {type: 'scene', file: 'scene.pkg'}));
  drewFirstFrame = true;
  if (paused) scene.pause();
  send('ready');
 } catch {
  scene?.destroy();
  send('failed');
 }
});
