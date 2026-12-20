import {sceneByteLimit} from './scene-format';
import runtime from './scene-runtime.js?raw';

const errorMessage = 'Не удалось воспроизвести сцену на этом устройстве.';
const engine = () => import('/node_modules/webwallgl/webwallgl.global.min.js?raw').then(bundle => bundle.default);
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

export function mountWorkshopScene(host: HTMLElement, bytes: ArrayBuffer, fps = 30, onLateError?: () => void) {
 const frame = document.createElement('iframe');
 frame.title = 'Сцена Wallpaper Engine';
 frame.sandbox.add('allow-scripts');
 frame.tabIndex = -1;
 frame.setAttribute('aria-hidden', 'true');
 frame.className = 'block size-full border-0';
 let disposed = false;
 let ended = false;
 let requestedPause = false;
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
  if (event.data?.type === 'ready') finish();
  else if (event.data?.type === 'failed') {
   const late = ended;
   dispose();
   if (late) onLateError?.();
  }
 }
 function setPaused(paused: boolean) {
  requestedPause = paused;
  if (!disposed) frame.contentWindow?.postMessage({type: paused ? 'pause' : 'resume'}, '*');
 }
 function dispose() {
  if (disposed) return;
  disposed = true;
  window.removeEventListener('message', onMessage);
  frame.remove();
  finish(new Error(errorMessage));
 }
 const timeout = window.setTimeout(() => {
  dispose();
 }, 15_000);
 if (!bytes.byteLength || bytes.byteLength > sceneByteLimit) dispose();
 else {
  window.addEventListener('message', onMessage);
  void engine()
   .then(bundle => {
    if (disposed) return;
    frame.addEventListener(
     'load',
     () => {
      if (disposed || !frame.contentWindow) return;
      frame.contentWindow.postMessage({type: 'load', bytes, fps}, '*', [bytes]);
      setPaused(requestedPause);
     },
     {once: true}
    );
    frame.srcdoc = frameMarkup(bundle);
    host.append(frame);
   })
   .catch(dispose);
 }
 return {ready, setPaused, dispose};
}
