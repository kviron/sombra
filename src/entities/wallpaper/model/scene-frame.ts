import {attachScenePointer} from './scene-pointer';
import {acceptsWallpaperStats, reportSceneWallpaperStats, watchWallpaperStatsEnabled} from './wallpaper-render-stats';
import runtime from './scene-runtime.js?raw';

const errorMessage = 'Не удалось воспроизвести сцену на этом устройстве.';
const engine = () => import('virtual:sombra-scene-engine').then(bundle => bundle.default);
const escapeScript = (text: string) => text.replace(/<\/script/gi, '<\\/script');

function frameMarkup(bundle: string) {
 const nonce = crypto.randomUUID();
 const policy = [
  "default-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'img-src blob: data:',
  'media-src blob:',
  'font-src blob: data:',
  "style-src 'unsafe-inline'",
  `script-src 'nonce-${nonce}'`
 ].join('; ');
 return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<style>html,body,#scene{margin:0;width:100%;height:100%;overflow:hidden}canvas{width:100%;height:100%}</style>
<div id="scene"></div><script nonce="${nonce}">${escapeScript(bundle)}</script>
<script nonce="${nonce}">${escapeScript(runtime)}</script>`;
}

export function mountWorkshopScene(
 host: HTMLElement,
 readEntry: (name: string) => Promise<ArrayBuffer>,
 release: () => void,
 fps = 30,
 onLateError?: () => void
) {
 const frame = document.createElement('iframe');
 frame.title = 'Сцена Wallpaper Engine';
 frame.sandbox.add('allow-scripts');
 frame.tabIndex = -1;
 frame.setAttribute('aria-hidden', 'true');
 frame.className = 'block size-full border-0';
 let disposed = false;
 let ended = false;
 let requestedPause = false;
 let statsTimer: number | undefined;
 let statsRequested = false;
 const stopStats = () => {
  window.clearInterval(statsTimer);
  statsTimer = undefined;
  statsRequested = false;
  reportSceneWallpaperStats(host);
 };
 const unwatchStats = watchWallpaperStatsEnabled(enabled => {
  stopStats();
  if (enabled)
   statsTimer = window.setInterval(() => {
    if (!ended || requestedPause || !acceptsWallpaperStats(host)) {
     reportSceneWallpaperStats(host);
     statsRequested = false;
     return;
    }
    statsRequested = true;
    frame.contentWindow?.postMessage({type: 'render-stats'}, '*');
   }, 1000);
 });
 let entries: MessagePort | undefined;
 const pointer = attachScenePointer(
  host,
  () => ended && !disposed && !requestedPause,
  input => entries?.postMessage(input)
 );
 let queued = 0;
 let readQueue = Promise.resolve();
 let rejectReady: (error: Error) => void = () => {};
 let resolveReady: () => void = () => {};
 const ready = new Promise<void>((resolve, reject) => {
  resolveReady = resolve;
  rejectReady = reject;
 });
 function finish(error?: Error) {
  if (ended) return;
  ended = true;
  window.clearTimeout(timeout);
  if (error) rejectReady(error);
  else resolveReady();
 }
 function onMessage(event: MessageEvent) {
  if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== 'null') return;
  if (event.data?.type === 'render-stats') {
   if (!statsRequested || requestedPause || !acceptsWallpaperStats(host)) return;
   statsRequested = false;
   const {fps, width, height} = event.data;
   if (
    typeof fps === 'number' &&
    Number.isFinite(fps) &&
    fps >= 0 &&
    fps <= 360 &&
    Number.isSafeInteger(width) &&
    width > 0 &&
    width <= 32768 &&
    Number.isSafeInteger(height) &&
    height > 0 &&
    height <= 32768
   )
    reportSceneWallpaperStats(host, {fps: Math.round(fps), width, height});
   return;
  }
  if (event.data?.type === 'ready') finish();
  else if (event.data?.type === 'failed') {
   const late = ended;
   dispose();
   if (late) onLateError?.();
  }
 }
 function useEntryPort(port: MessagePort) {
  entries = port;
  port.onmessage = event => {
   const {request, name} = event.data ?? {};
   if (!Number.isSafeInteger(request) || disposed) return;
   if (typeof name !== 'string' || name.length > 512 || queued >= 32) {
    port.postMessage({request, unavailable: true});
    return;
   }
   queued++;
   readQueue = readQueue.then(async () => {
    try {
     if (!disposed) {
      const bytes = await readEntry(name);
      if (!disposed) port.postMessage({request, bytes}, [bytes]);
     }
    } catch {
     if (!disposed) port.postMessage({request, unavailable: true});
    } finally {
     queued--;
    }
   });
  };
 }
 function setPaused(paused: boolean) {
  requestedPause = paused;
  if (paused) {
   pointer.clear();
   statsRequested = false;
   reportSceneWallpaperStats(host);
  }
  // Keep pause/resume ordered with pointer input on the frame's private port.
  if (!disposed) entries?.postMessage({type: 'scene-paused', paused});
 }
 function dispose() {
  if (disposed) return;
  disposed = true;
  pointer.dispose();
  unwatchStats();
  stopStats();
  window.removeEventListener('message', onMessage);
  entries?.close();
  release();
  frame.remove();
  finish(new Error(errorMessage));
 }
 const timeout = window.setTimeout(() => {
  dispose();
 }, 15_000);
 window.addEventListener('message', onMessage);
 void engine()
  .then(bundle => {
   if (disposed) return;
   frame.addEventListener(
    'load',
    () => {
     if (disposed || !frame.contentWindow) return;
     const channel = new MessageChannel();
     useEntryPort(channel.port1);
     frame.contentWindow.postMessage({type: 'load', fps}, '*', [channel.port2]);
     setPaused(requestedPause);
    },
    {once: true}
   );
   frame.srcdoc = frameMarkup(bundle);
   host.append(frame);
  })
  .catch(dispose);
 return {ready, setPaused, dispose};
}
