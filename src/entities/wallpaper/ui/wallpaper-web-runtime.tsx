import {useEffect, useRef} from 'react';

import {nextWallpaperFrameTime} from '../model/video-frame-pacing';
import {createWallpaperWebStats} from '../model/wallpaper-render-stats';
import {
 createPngFrameTransport,
 createWgcFrameTransport,
 type WebWallpaperTransport
} from '../model/web-frame-transport';
import {useWallpaperWebAudio} from '../model/use-wallpaper-web-audio';
import {useWallpaperWebMedia} from '../model/use-wallpaper-web-media';
import {wallpaperPointer} from '../model/web-wallpaper-pointer';

/** Sample the focused, presented backdrop without intercepting application input. */
export function WallpaperWebRuntime({
 token,
 raw = false,
 presentedByRenderer = true,
 audioReactive = false,
 mediaMetadata = false,
 frameRate,
 paused,
 onReady,
 onError
}: {
 token: string;
 raw?: boolean;
 presentedByRenderer?: boolean;
 audioReactive?: boolean;
 mediaMetadata?: boolean;
 frameRate: number;
 paused: boolean;
 onReady: () => void;
 onError: (reason?: Error) => void;
}) {
 const current = useRef({frameRate, paused, presentedByRenderer, onReady, onError});
 const image = useRef<HTMLImageElement>(null);
 const canvas = useRef<HTMLCanvasElement>(null);
 useWallpaperWebAudio(token, raw, audioReactive && presentedByRenderer && !paused);
 useWallpaperWebMedia(token, raw, mediaMetadata && presentedByRenderer && !paused);
 const wake = useRef<(() => void) | null>(null);
 current.current = {frameRate, paused, presentedByRenderer, onReady, onError};
 useEffect(() => {
  const img = image.current;
  const output = raw ? canvas.current : img;
  if (!output) return;
  const stats = createWallpaperWebStats(output, raw ? 'WGC' : 'PNG');
  let transport: WebWallpaperTransport;
  try {
   transport = raw
    ? createWgcFrameTransport(token, output as HTMLCanvasElement)
    : createPngFrameTransport(token, output as HTMLImageElement);
  } catch (reason) {
   current.current.onError(reason instanceof Error ? reason : new Error(String(reason)));
   return;
  }
  let alive = true;
  let scheduled = 0;
  let deadlineTimer: number | undefined;
  let ready = false;
  let working = false;
  let pausedInBrowser = false;
  let next = -Infinity;
  let lastFrameRate = 0;
  let lastMeasuredAckAt: number | undefined;
  let pointer: PointerEvent | undefined;
  let click: PointerEvent | undefined;
  const clearPointer = () => {
   pointer = undefined;
   click = undefined;
  };
  const presented = () =>
   current.current.presentedByRenderer && !!output.closest('[data-wallpaper-transition="presented"]');
  const inputVisible = () =>
   presented() &&
   document.hasFocus() &&
   !document.hidden &&
   !document.querySelector('[role="dialog"], [role="alertdialog"]');
  const move = (event: PointerEvent) => {
   if (current.current.paused || document.hidden) return clearPointer();
   if (event.isTrusted && event.isPrimary && event.pointerType === 'mouse') pointer = event;
  };
  const leftClick = (event: MouseEvent) => {
   if (
    current.current.paused ||
    !inputVisible() ||
    !(event instanceof PointerEvent) ||
    !event.isTrusted ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.detail !== 1 ||
    event.pointerType !== 'mouse' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !(event.target instanceof HTMLElement) ||
    !event.target.matches('[data-wallpaper-click-surface]') ||
    window.getSelection()?.isCollapsed === false
   )
    return;
   click = event;
  };
  window.addEventListener('pointermove', move, {capture: true, passive: true});
  window.addEventListener('click', leftClick, {passive: true});
  document.documentElement.addEventListener('pointerleave', clearPointer);
  window.addEventListener('blur', clearPointer);
  const shouldPumpWgc = () => raw && ready && !document.hidden && presented();
  const shouldScheduleByDeadline = () => shouldPumpWgc() && current.current.frameRate > 0;
  const cancelScheduled = () => {
   cancelAnimationFrame(scheduled);
   if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer);
   deadlineTimer = undefined;
  };
  const frame = async (now: number) => {
   if (!alive || working) return;
   working = true;
   try {
    const policy = current.current;
    const pause = ready && policy.paused;
    if (pause || policy.frameRate !== lastFrameRate) {
     next = -Infinity;
     lastMeasuredAckAt = undefined;
    }
    if (pause) clearPointer();
    lastFrameRate = policy.frameRate;
    if (pausedInBrowser !== pause) {
     await transport.pause(pause);
     pausedInBrowser = pause;
     if (pause) stats.reset();
     if (!alive) return;
    }
    const due = pause ? undefined : nextWallpaperFrameTime(now, next, policy.frameRate ? 1000 / policy.frameRate : 0);
    if (due !== undefined) {
     next = due;
     const pressed = click && performance.now() - click.timeStamp <= 1000 ? click : undefined;
     const event = pressed ?? pointer;
     const position =
      event && event.target instanceof Element && event.target.isConnected && inputVisible()
       ? wallpaperPointer(
          pressed
           ? {
              isTrusted: pressed.isTrusted,
              isPrimary: true,
              pointerType: pressed.pointerType,
              buttons: pressed.buttons,
              clientX: pressed.clientX,
              clientY: pressed.clientY
             }
           : event,
          output.getBoundingClientRect(),
          transport.extent()
         )
       : undefined;
     const sample = pressed && position ? {...position, click: true} : position;
     clearPointer();
     // Piggyback on the single frame already in flight; unfinished events are never queued.
     const measure = raw && stats.enabled() && !document.hidden && presented();
     const requestAt = measure ? performance.now() : undefined;
     const timing = await transport.draw(sample, measure, policy.frameRate);
     const ackAt = measure ? performance.now() : undefined;
     if (!alive) return;
     const fresh = !timing || !('idle' in timing);
     const measured =
      timing &&
      fresh &&
      requestAt !== undefined &&
      ackAt !== undefined &&
      !current.current.paused &&
      current.current.frameRate === policy.frameRate &&
      stats.enabled() &&
      !document.hidden &&
      presented();
     const measuredTiming =
      measured && lastMeasuredAckAt !== undefined
       ? {...timing, requestUs: (ackAt - requestAt) * 1000, idleUs: (requestAt - lastMeasuredAckAt) * 1000}
       : undefined;
     lastMeasuredAckAt = measured ? ackAt : undefined;
     if (fresh && !current.current.paused && current.current.presentedByRenderer) {
      const {width, height} = transport.extent();
      stats.frame(width, height, ackAt, measuredTiming);
     }
     if (fresh && !ready) {
      ready = true;
      current.current.onReady();
     }
    }
   } catch (reason) {
    stats.reset();
    if (alive) current.current.onError(reason instanceof Error ? reason : new Error(String(reason)));
    return;
   } finally {
    working = false;
   }
   if (!alive) return;
   if (ready && current.current.paused !== pausedInBrowser) void frame(performance.now());
   else if (!pausedInBrowser) {
    if (shouldPumpWgc() && current.current.frameRate === 0) {
     // Auto asks for the next new native frame immediately after release + ACK.
     // No second display tick, timer clamp, duplicate paint or artificial FPS cap.
     void frame(performance.now());
    } else if (shouldScheduleByDeadline()) {
     // A serial draw can finish after the next refresh. Wake at its cap deadline
     // instead of waiting for an additional refresh after ACK.
     deadlineTimer = window.setTimeout(
      () => {
       deadlineTimer = undefined;
       if (shouldScheduleByDeadline()) void frame(performance.now());
       else scheduled = requestAnimationFrame(frame);
      },
      Math.max(0, next - performance.now())
     );
    } else scheduled = requestAnimationFrame(frame);
   }
  };
  const visibilityChanged = () => {
   clearPointer();
   lastMeasuredAckAt = undefined;
   if (deadlineTimer === undefined) return;
   cancelScheduled();
   scheduled = requestAnimationFrame(frame);
  };
  document.addEventListener('visibilitychange', visibilityChanged);
  // A minimized webview may stop firing rAF entirely. Prop changes deliver pause directly.
  wake.current = () => {
   lastMeasuredAckAt = undefined;
   cancelScheduled();
   if (raw && !ready) scheduled = requestAnimationFrame(frame);
   else void frame(performance.now());
  };
  // Start without waiting for rAF; it may be throttled while the window is transitioning.
  if (raw) scheduled = requestAnimationFrame(frame);
  else void frame(performance.now());
  return () => {
   alive = false;
   stats.reset();
   clearPointer();
   window.removeEventListener('pointermove', move, true);
   window.removeEventListener('click', leftClick);
   document.documentElement.removeEventListener('pointerleave', clearPointer);
   window.removeEventListener('blur', clearPointer);
   document.removeEventListener('visibilitychange', visibilityChanged);
   wake.current = null;
   cancelScheduled();
   transport.dispose();
  };
 }, [token, raw]);
 useEffect(() => {
  wake.current?.();
 }, [paused, frameRate]);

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
