import {useEffect, useRef, useState, type SyntheticEvent} from 'react';
import {tauri} from '@/shared/api';
import {shouldPauseWallpaper} from '../model/playback-policy';
import {readWorkshopWebDocument, WorkshopWebRuntimeRequired} from '../model/web-wallpaper';
import {WallpaperWebRuntime} from './wallpaper-web-runtime';

type NativeRuntime = {url: string; token: string; raw: boolean};
const resizeFailure = 'WGC_WINDOW_RESIZED';
const slotBusy = 'WGC_SLOT_BUSY';
const maxBusyRetries = 4;

/** Only the document actually mounted in the backdrop may commit a staged Web candidate. */
export function WallpaperWeb({
 url,
 assetId,
 frameRate = 0,
 pauseWhenInactive = false,
 pauseWhenHidden = true,
 onReady,
 onError
}: {
 url: string;
 assetId?: string;
 frameRate?: number;
 pauseWhenInactive?: boolean;
 pauseWhenHidden?: boolean;
 onReady?: () => void;
 onError: (reason?: Error) => void;
}) {
 const [loaded, setLoaded] = useState<{url: string; html: string}>();
 const [runtime, setRuntime] = useState<NativeRuntime>();
 const [staging, setStaging] = useState<NativeRuntime>();
 const nativeFailed = useRef<(token: string, reason?: Error) => void>(() => {});
 const nativeReady = useRef<(token: string) => void>(() => {});
 const wakeWgcRetry = useRef<(() => void) | null>(null);
 const retryAnchor = useRef<HTMLDivElement>(null);
 const [pausedState, setPausedState] = useState(false);
 const notify = useRef({onReady, onError});
 const currentFrame = useRef<HTMLIFrameElement>(null);
 const paused = useRef(false);
 const captureFrameRate = useRef(frameRate);
 useEffect(() => {
  captureFrameRate.current = frameRate;
 }, [frameRate]);
 function syncFrame(frame = currentFrame.current) {
  frame?.contentWindow?.postMessage({type: 'sombra-web-playback', paused: paused.current}, '*');
 }
 useEffect(() => {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let focused = document.hasFocus();
  let minimized = false;
  let active = true;
  let detach: (() => void) | undefined;
  let request = 0;
  const sync = () => {
   if (!active) return;
   paused.current = shouldPauseWallpaper(
    {pauseWhenInactive, pauseWhenHidden},
    {focused, hidden: document.hidden || minimized, reducedMotion: motion.matches}
   );
   setPausedState(paused.current);
   syncFrame();
  };
  const focus = () => {
   focused = document.hasFocus();
   sync();
  };
  const blur = () => {
   focused = false;
   sync();
  };
  const refresh = async () => {
   if (!pauseWhenHidden || !tauri.isTauri()) return;
   const version = ++request;
   const value = await tauri.window.isMinimized();
   if (active && version === request && value !== undefined) {
    minimized = value;
    sync();
   }
  };
  const visibility = () => {
   sync();
   void refresh();
  };
  if (tauri.isTauri() && (pauseWhenInactive || pauseWhenHidden)) {
   void tauri.window
    .onActivityChanged(value => {
     if (value !== undefined) focused = value;
     visibility();
    }, pauseWhenHidden)
    .then(fn => {
     if (active) detach = fn;
     else fn();
    });
   void refresh();
  }
  window.addEventListener('focus', focus);
  window.addEventListener('blur', blur);
  document.addEventListener('visibilitychange', visibility);
  motion.addEventListener('change', sync);
  sync();
  return () => {
   active = false;
   detach?.();
   window.removeEventListener('focus', focus);
   window.removeEventListener('blur', blur);
   document.removeEventListener('visibilitychange', visibility);
   motion.removeEventListener('change', sync);
  };
 }, [pauseWhenInactive, pauseWhenHidden]);
 useEffect(() => {
  notify.current = {onReady, onError};
 }, [onReady, onError]);
 useEffect(() => {
  const controller = new AbortController();
  let owned: NativeRuntime | undefined;
  let retry: NativeRuntime | undefined;
  let switching = false;
  let resizeRetry = false;
  let busyRetries = 0;
  let pngReady = false;
  let startingRetry = false;
  let transitionObserver: MutationObserver | undefined;
  let timer = 0;
  setStaging(undefined);
  const stop = ({token, raw}: {token: string; raw: boolean}) =>
   (raw ? tauri.commands.wallpapers.stopWebWgc(token) : tauri.commands.wallpapers.stopWebRuntime(token)).catch(
    () => undefined
   );
  const startRaw = (id: string) =>
   tauri.commands.wallpapers.startWebWgc(id, captureFrameRate.current).then(
    token => ({token, busy: false}),
    (reason: unknown) => ({token: null, busy: (reason instanceof Error ? reason.message : reason) === slotBusy})
   );
  const start = async (tryRaw: boolean) => {
   if (!assetId) return;
   const result = tryRaw ? await startRaw(assetId) : undefined;
   const raw = result?.token;
   if (controller.signal.aborted) {
    if (raw) await stop({token: raw, raw: true});
    return;
   }
   if (result?.busy) {
    busyRetries = maxBusyRetries;
    wakeWgcRetry.current = armRetry;
    document.addEventListener('visibilitychange', armRetry);
   }
   pngReady = false;
   const next = raw
    ? {token: raw, raw: true}
    : {token: await tauri.commands.wallpapers.startWebRuntime(assetId), raw: false};
   if (controller.signal.aborted) await stop(next);
   else {
    owned = {url, ...next};
    setRuntime(owned);
   }
  };
  const disarmRetry = () => {
   resizeRetry = false;
   busyRetries = 0;
   window.clearTimeout(timer);
   window.removeEventListener('resize', armRetry);
   document.removeEventListener('visibilitychange', armRetry);
   transitionObserver?.disconnect();
   transitionObserver = undefined;
   if (wakeWgcRetry.current === armRetry) wakeWgcRetry.current = null;
  };
  const busyLayerReady = () => {
   const transition = retryAnchor.current?.closest('[data-wallpaper-transition]');
   if (!transition || transition.getAttribute('data-wallpaper-transition') === 'presented') return true;
   // A group standby should not claim the singleton before it is actually shown.
   if (!transitionObserver) {
    transitionObserver = new MutationObserver(armRetry);
    transitionObserver.observe(transition, {attributeFilter: ['data-wallpaper-transition']});
   }
   return false;
  };
  const canRetry = () =>
   (resizeRetry || busyRetries > 0) &&
   pngReady &&
   !!owned &&
   !owned.raw &&
   !startingRetry &&
   !controller.signal.aborted &&
   !paused.current &&
   !document.hidden &&
   (busyRetries === 0 || busyLayerReady());
  const armRetry = () => {
   if (!canRetry()) return;
   window.clearTimeout(timer);
   timer = window.setTimeout(async () => {
    if (!assetId || !canRetry()) return;
    // A previous crossfade layer keeps the sole WGC slot until it is removed.
    // Retry only that transient result; an unsupported stream stays on PNG.
    const wasBusy = busyRetries > 0;
    if (wasBusy) busyRetries--;
    else resizeRetry = false; // One WGC attempt for this resize.
    startingRetry = true;
    const {token, busy} = await startRaw(assetId);
    startingRetry = false;
    if (controller.signal.aborted || !owned || owned.raw || retry) {
     if (token) void stop({token, raw: true});
     return;
    }
    if (!token) {
     if (wasBusy && busy && busyRetries > 0) armRetry();
     else disarmRetry();
     return;
    }
    if (paused.current || document.hidden || (wasBusy && !busyLayerReady())) {
     if (wasBusy) busyRetries++;
     else resizeRetry = true;
     void stop({token, raw: true});
     return;
    }
    disarmRetry();
    retry = {url, token, raw: true};
    setStaging(retry);
   }, 320);
  };
  nativeReady.current = token => {
   if (controller.signal.aborted) return;
   if (retry?.token === token && owned && !owned.raw) {
    const former = owned;
    owned = retry;
    retry = undefined;
    setRuntime(owned);
    setStaging(undefined);
    void stop(former);
   } else if (owned?.token === token) {
    pngReady = !owned.raw;
    notify.current.onReady?.();
    armRetry();
   }
  };
  nativeFailed.current = (token, reason) => {
   if (controller.signal.aborted) return;
   if (retry?.token === token) {
    void stop(retry);
    retry = undefined;
    setStaging(undefined);
    return;
   }
   if (switching || owned?.token !== token) return;
   const failed = owned;
   owned = undefined;
   if (!failed.raw) {
    disarmRetry();
    void stop(failed);
    notify.current.onError(reason);
    return;
   }
   resizeRetry = reason?.message === resizeFailure;
   if (resizeRetry) {
    wakeWgcRetry.current = armRetry;
    window.addEventListener('resize', armRetry);
    document.addEventListener('visibilitychange', armRetry);
   }
   switching = true;
   void stop(failed)
    .then(async () => {
     if (!controller.signal.aborted) await start(false);
    })
    .catch(error => {
     if (!controller.signal.aborted) notify.current.onError(error instanceof Error ? error : new Error(String(error)));
    })
    .finally(() => {
     switching = false;
    });
  };
  if (!url.startsWith('blob:')) {
   notify.current.onError();
   return;
  }
  void fetch(url, {signal: controller.signal, credentials: 'omit'})
   .then(response => {
    if (!response.ok) throw new Error('Веб-проект недоступен.');
    return response.blob();
   })
   .then(readWorkshopWebDocument)
   .then(html => {
    if (!controller.signal.aborted) setLoaded({url, html});
   })
   .catch(async reason => {
    if (controller.signal.aborted) return;
    if (reason instanceof WorkshopWebRuntimeRequired && assetId && tauri.isTauri()) {
     try {
      await start(true);
      return;
     } catch (nativeReason) {
      if (!controller.signal.aborted)
       notify.current.onError(nativeReason instanceof Error ? nativeReason : new Error(String(nativeReason)));
      return;
     }
    }
    notify.current.onError(reason instanceof Error ? reason : undefined);
   });
  return () => {
   controller.abort();
   disarmRetry();
   if (retry) void stop(retry);
   if (owned) void stop(owned);
  };
 }, [url, assetId]);
 useEffect(() => {
  if (!pausedState) wakeWgcRetry.current?.();
 }, [pausedState]);

 function ready(event: SyntheticEvent<HTMLIFrameElement>) {
  const frame = event.currentTarget;
  syncFrame(frame);
  // The opaque frame sends no messages to the app. Require its
  // completed load plus a presentation opportunity while it is still the mounted frame.
  requestAnimationFrame(() =>
   requestAnimationFrame(() => {
    if (currentFrame.current === frame && frame.isConnected) notify.current.onReady?.();
   })
  );
 }

 if (runtime?.url === url)
  return [runtime, staging]
   .filter((slot): slot is NativeRuntime => !!slot && slot.url === url)
   .map(slot => (
    <div
     key={slot.token}
     ref={slot === runtime ? retryAnchor : undefined}
     className={slot === runtime ? 'contents' : 'invisible'}
    >
     <WallpaperWebRuntime
      token={slot.token}
      raw={slot.raw}
      presentedByRenderer={slot === runtime}
      frameRate={frameRate}
      paused={pausedState}
      onReady={() => nativeReady.current(slot.token)}
      onError={reason => nativeFailed.current(slot.token, reason)}
     />
    </div>
   ));
 if (loaded?.url !== url) return null;
 return (
  <iframe
   key={url}
   ref={currentFrame}
   aria-hidden="true"
   data-wallpaper-web
   title="Локальные веб-обои"
   className="pointer-events-none absolute inset-0 size-full border-0"
   tabIndex={-1}
   sandbox="allow-scripts"
   referrerPolicy="no-referrer"
   srcDoc={loaded.html}
   onLoad={ready}
  />
 );
}
