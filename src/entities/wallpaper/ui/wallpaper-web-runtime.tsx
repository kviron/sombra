import {useEffect, useRef} from 'react';
import {tauri} from '@/shared/api';

import {webWallpaperTimings} from '../model/web-wallpaper-timing';
import {wallpaperPointer} from '../model/web-wallpaper-pointer';

/** PNG output; movement only is sampled while this backdrop is presented in the focused app. */
export function WallpaperWebRuntime({
 token,
 raw = false,
 frameRate,
 paused,
 onReady,
 onError
}: {
 token: string;
 raw?: boolean;
 frameRate: number;
 paused: boolean;
 onReady: () => void;
 onError: (reason?: Error) => void;
}) {
 const current = useRef({frameRate, paused, onReady, onError});
 const image = useRef<HTMLImageElement>(null);
 const canvas = useRef<HTMLCanvasElement>(null);
 const wake = useRef<(() => void) | null>(null);
 current.current = {frameRate, paused, onReady, onError};
 useEffect(() => {
  const img = image.current;
  const output = raw ? canvas.current : img;
  if (!output) return;
  const context = raw ? canvas.current?.getContext('2d') : undefined;
  type Handler = (event: {additionalData?: unknown; getBuffer: () => ArrayBuffer}) => void;
  const bridge = (
   window as Window & {
    chrome?: {
     webview?: {
      addEventListener: (name: string, handler: Handler) => void;
      removeEventListener: (name: string, handler: Handler) => void;
      releaseBuffer: (buffer: ArrayBuffer) => void;
     };
    };
   }
  ).chrome?.webview;
  if (raw && (!bridge || !context)) {
   current.current.onError(new Error('Не удалось открыть поверхность веб-обоев.'));
   return;
  }
  let timings: ReturnType<typeof webWallpaperTimings> | undefined;
  if (import.meta.env.DEV) {
   try {
    if (sessionStorage.getItem('sombra.workshop.webTiming') === '1') timings = webWallpaperTimings();
   } catch {
    // Metrics are optional even when the browser denies session storage.
   }
  }
  let alive = true;
  let scheduled = 0;
  let ready = false;
  let working = false;
  let pausedInBrowser = false;
  let next = -Infinity;
  let shown: string | undefined;
  let loading: string | undefined;
  let pointer: PointerEvent | undefined;
  let sequence = 0;
  let waitFrame: {sequence: number; resolve: () => void; reject: (error: unknown) => void} | undefined;
  const clearPointer = () => {
   pointer = undefined;
  };
  const presented = () => !!output.closest('[data-wallpaper-transition="presented"]');
  const inputVisible = () =>
   presented() &&
   document.hasFocus() &&
   !document.hidden &&
   !document.querySelector('[role="dialog"], [role="alertdialog"]');
  const move = (event: PointerEvent) => {
   if (current.current.paused || !inputVisible()) return clearPointer();
   pointer = event;
  };
  window.addEventListener('pointermove', move, {capture: true, passive: true});
  document.documentElement.addEventListener('pointerleave', clearPointer);
  window.addEventListener('blur', clearPointer);
  document.addEventListener('visibilitychange', clearPointer);
  const revoke = (url?: string) => {
   if (url) URL.revokeObjectURL(url);
  };
  const shared: Handler = event => {
   const meta = event.additionalData as {
    kind?: string;
    token?: string;
    sequence?: number;
    width?: number;
    height?: number;
   } | null;
   if (!raw || meta?.kind !== 'sombra-wallpaper-rgba' || meta.token !== token) return;
   let buffer: ArrayBuffer | undefined;
   try {
    buffer = event.getBuffer();
    if (!alive || !context || !waitFrame || meta.sequence !== waitFrame.sequence) return;
    const {width, height} = meta;
    if (
     typeof width !== 'number' ||
     typeof height !== 'number' ||
     !Number.isSafeInteger(width) ||
     !Number.isSafeInteger(height) ||
     width <= 0 ||
     height <= 0 ||
     width * height * 4 !== buffer.byteLength ||
     buffer.byteLength > 64 * 1024 * 1024
    )
     throw new Error('Веб-рендерер вернул кадр неожиданного размера.');
    if (context.canvas.width !== width) context.canvas.width = width;
    if (context.canvas.height !== height) context.canvas.height = height;
    context.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
    waitFrame.resolve();
   } catch (reason) {
    waitFrame?.reject(reason);
   } finally {
    if (buffer) bridge?.releaseBuffer(buffer);
   }
  };
  if (raw) bridge?.addEventListener('sharedbufferreceived', shared);
  async function drawRaw(sample?: {x: number; y: number}) {
   const nextSeq = sequence++;
   let timer = 0;
   try {
    const painted = new Promise<void>((resolve, reject) => {
     waitFrame = {sequence: nextSeq, resolve, reject};
     timer = window.setTimeout(() => reject(new Error('Истекло время ожидания кадра веб-обоев.')), 5000);
    });
    await Promise.all([tauri.commands.wallpapers.readWebWgc(token, nextSeq, sample), painted]);
    if (alive) await tauri.commands.wallpapers.ackWebWgc(token, nextSeq);
   } finally {
    window.clearTimeout(timer);
    waitFrame = undefined;
   }
  }
  const frame = async (now: number) => {
   if (!alive || working) return;
   working = true;
   try {
    const policy = current.current;
    const pause = ready && policy.paused;
    if (pause) clearPointer();
    if (pausedInBrowser !== pause) {
     await (raw
      ? tauri.commands.wallpapers.pauseWebWgc(token, pause)
      : tauri.commands.wallpapers.pauseWebRuntime(token, pause));
     pausedInBrowser = pause;
     timings?.reset();
     if (!alive) return;
    }
    if (!pause && now >= next) {
     next = now + (policy.frameRate ? 1000 / policy.frameRate : 0);
     const sample =
      pointer && inputVisible()
       ? wallpaperPointer(pointer, output.getBoundingClientRect(), {
          width: img?.naturalWidth ?? canvas.current?.width ?? 0,
          height: img?.naturalHeight ?? canvas.current?.height ?? 0
         })
       : undefined;
     clearPointer();
     // Piggyback on the single frame already in flight; unfinished events are never queued.
     if (raw) await drawRaw(sample);
     else if (img) {
      const requestAt = timings ? performance.now() : 0;
      const bytes = await tauri.commands.wallpapers.readWebFrame(token, sample);
      const receivedAt = timings ? performance.now() : 0;
      if (!alive) return;
      loading = URL.createObjectURL(new Blob([bytes], {type: 'image/png'}));
      img.src = loading;
      await img.decode().catch(() => {
       throw new Error('Веб-рендерер вернул кадр, который не удалось декодировать.');
      });
      if (!alive) return;
      if (timings) {
       const report = timings.frame(requestAt, receivedAt, performance.now());
       if (report) console.debug('[sombra:workshop-web] frame timing', report);
      }
      revoke(shown);
      shown = loading;
      loading = undefined;
     }
     if (!alive) return;
     if (!ready) {
      ready = true;
      current.current.onReady();
     }
    }
   } catch (reason) {
    if (alive) current.current.onError(reason instanceof Error ? reason : new Error(String(reason)));
    return;
   } finally {
    working = false;
   }
   if (!alive) return;
   if (ready && current.current.paused !== pausedInBrowser) void frame(performance.now());
   else if (!pausedInBrowser) scheduled = requestAnimationFrame(frame);
  };
  // A minimized webview may stop firing rAF entirely. Prop changes deliver pause directly.
  wake.current = () => {
   cancelAnimationFrame(scheduled);
   if (raw && !ready) scheduled = requestAnimationFrame(frame);
   else void frame(performance.now());
  };
  // Start without waiting for rAF; it may be throttled while the window is transitioning.
  if (raw) scheduled = requestAnimationFrame(frame);
  else void frame(performance.now());
  return () => {
   alive = false;
   clearPointer();
   window.removeEventListener('pointermove', move, true);
   document.documentElement.removeEventListener('pointerleave', clearPointer);
   window.removeEventListener('blur', clearPointer);
   document.removeEventListener('visibilitychange', clearPointer);
   wake.current = null;
   cancelAnimationFrame(scheduled);
   if (raw) bridge?.removeEventListener('sharedbufferreceived', shared);
   waitFrame?.reject(new Error('Показ кадра отменён.'));
   img?.removeAttribute('src');
   revoke(loading);
   revoke(shown);
  };
 }, [token, raw]);
 useEffect(() => {
  wake.current?.();
 }, [paused]);

 if (raw)
  return (
   <canvas
    ref={canvas}
    aria-hidden="true"
    data-wallpaper-web-runtime
    className="pointer-events-none absolute inset-0 size-full object-cover select-none"
   />
  );
 return (
  <img
   ref={image}
   alt=""
   draggable={false}
   aria-hidden="true"
   data-wallpaper-web-runtime
   className="pointer-events-none absolute inset-0 size-full object-cover select-none"
  />
 );
}
