import {useEffect, useRef} from 'react';
import {tauri} from '@/shared/api';

import {webWallpaperTimings} from '../model/web-wallpaper-timing';
import {wallpaperPointer} from '../model/web-wallpaper-pointer';

/** PNG output; movement only is sampled while this backdrop is presented in the focused app. */
export function WallpaperWebRuntime({
 token,
 frameRate,
 paused,
 onReady,
 onError
}: {
 token: string;
 frameRate: number;
 paused: boolean;
 onReady: () => void;
 onError: (reason?: Error) => void;
}) {
 const current = useRef({frameRate, paused, onReady, onError});
 const image = useRef<HTMLImageElement>(null);
 const wake = useRef<(() => void) | null>(null);
 current.current = {frameRate, paused, onReady, onError};
 useEffect(() => {
  const img = image.current;
  if (!img) return;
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
  const clearPointer = () => {
   pointer = undefined;
  };
  const presented = () => !!img.closest('[data-wallpaper-transition="presented"]');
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
  const frame = async (now: number) => {
   if (!alive || working) return;
   working = true;
   try {
    const policy = current.current;
    const pause = ready && policy.paused;
    if (pause) clearPointer();
    if (pausedInBrowser !== pause) {
     await tauri.commands.wallpapers.pauseWebRuntime(token, pause);
     pausedInBrowser = pause;
     timings?.reset();
     if (!alive) return;
    }
    if (!pause && now >= next) {
     next = now + (policy.frameRate ? 1000 / policy.frameRate : 0);
     const sample =
      pointer && inputVisible()
       ? wallpaperPointer(pointer, img.getBoundingClientRect(), {width: img.naturalWidth, height: img.naturalHeight})
       : undefined;
     clearPointer();
     // Piggyback on the single frame already in flight; unfinished events are never queued.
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
   void frame(performance.now());
  };
  // Start without waiting for rAF; it may be throttled while the window is transitioning.
  void frame(performance.now());
  return () => {
   alive = false;
   clearPointer();
   window.removeEventListener('pointermove', move, true);
   document.documentElement.removeEventListener('pointerleave', clearPointer);
   window.removeEventListener('blur', clearPointer);
   document.removeEventListener('visibilitychange', clearPointer);
   wake.current = null;
   cancelAnimationFrame(scheduled);
   img.removeAttribute('src');
   revoke(loading);
   revoke(shown);
  };
 }, [token]);
 useEffect(() => {
  wake.current?.();
 }, [paused]);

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
