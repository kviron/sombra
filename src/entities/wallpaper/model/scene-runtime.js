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
function indexedSceneSource(port) {
 let sequence = 0;
 const pending = new Map();
 port.onmessage = event => {
  const {type, u, v, buttons, request, bytes, unavailable, paused: nextPause} = event.data ?? {};
  if (type === 'scene-paused') {
   if (typeof nextPause === 'boolean') updatePaused(nextPause);
   return;
  }
  if (type === 'scene-pointer-leave') {
   scene?.pointerLeave();
   return;
  }
  if (type === 'scene-pointer') {
   if (
    drewFirstFrame &&
    !paused &&
    Number.isFinite(u) &&
    u >= 0 &&
    u <= 1 &&
    Number.isFinite(v) &&
    v >= 0 &&
    v <= 1 &&
    (buttons === 0 || buttons === 1)
   ) {
    scene?.pushPointer(u, v, buttons);
   }
   return;
  }
  const finish = pending.get(request);
  if (!finish) return;
  if (unavailable) finish(undefined, new Error('Unavailable scene resource'));
  else finish(bytes?.byteLength ? new Uint8Array(bytes) : null);
 };
 const read = (name, signal) => {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const request = ++sequence;
  return new Promise((resolve, reject) => {
   const abort = () => finish(undefined, signal.reason);
   const finish = (bytes, error) => {
    pending.delete(request);
    signal?.removeEventListener('abort', abort);
    if (error) reject(error);
    else resolve(bytes);
   };
   pending.set(request, finish);
   signal?.addEventListener('abort', abort, {once: true});
   port.postMessage({request, name});
  });
 };
 return {
  scenePkg() {
   throw new Error('Whole-package loading is unavailable');
  },
  async sceneDir() {
   return {entry: 'scene.json', read};
  },
  async project() {
   return {type: 'scene', file: 'scene.json'};
  }
 };
}
function updatePaused(value) {
 paused = value;
 if (!drewFirstFrame) return;
 if (paused) {
  scene?.pointerLeave();
  scene?.pause();
 } else scene?.resume();
}
window.addEventListener('message', async event => {
 if (event.source !== parent || !event.data) return;
 const {type, fps} = event.data;
 if (type === 'render-stats') {
  if (!drewFirstFrame || paused || !scene?.stats?.running) return;
  const {width, height} = scene.canvas;
  parent.postMessage({type, fps: scene.stats.fps, width, height}, '*');
  return;
 }
 if (type !== 'load' || loaded || !event.ports[0]) return;
 loaded = true;
 try {
  scene = WebWallGL.createScene(document.querySelector('#scene'), {
   fit: 'cover',
   fps: [15, 30, 60].includes(fps) ? fps : 30,
   scripts: false,
   sceneForm: 'loose',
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
  await scene.load(indexedSceneSource(event.ports[0]));
  drewFirstFrame = true;
  if (paused) scene.pause();
  send('ready');
 } catch {
  scene?.destroy();
  send('failed');
 }
});
