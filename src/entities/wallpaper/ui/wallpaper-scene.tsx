import {useEffect, useRef} from 'react';
import {tauri} from '@/shared/api';
import {shouldPauseWallpaper} from '../model/playback-policy';
import {mountWorkshopScene} from '../model/scene-frame';
import {readSceneAssetId} from '../model/scene-format';

export function WallpaperScene({
 url,
 frameRate,
 pauseWhenInactive,
 pauseWhenHidden,
 onReady,
 onError
}: {
 url: string;
 frameRate: number;
 pauseWhenInactive: boolean;
 pauseWhenHidden: boolean;
 onReady?: () => void;
 onError: () => void;
}) {
 const host = useRef<HTMLDivElement>(null);
 const notify = useRef(onError);
 const ready = useRef(onReady);
 useEffect(() => {
  notify.current = onError;
  ready.current = onReady;
 }, [onError, onReady]);
 useEffect(() => {
  const target = host.current;
  if (!target) return;
  const abort = new AbortController();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let mounted: ReturnType<typeof mountWorkshopScene> | undefined;
  let isMinimized = false;
  let focused = document.hasFocus();
  let unlisten: (() => void) | undefined;
  const sync = () =>
   mounted?.setPaused(
    shouldPauseWallpaper(
     {pauseWhenInactive, pauseWhenHidden},
     {focused, hidden: document.hidden || isMinimized, reducedMotion: motion.matches}
    )
   );
  const onFocus = () => {
   focused = document.hasFocus();
   sync();
  };
  const load = async () => {
   const id = readSceneAssetId(url);
   if (!id) throw new Error('Expected a local scene asset');
   const token = await tauri.commands.wallpapers.openScene(id);
   const lease: {ping?: number} = {};
   const release = () => {
    window.clearInterval(lease.ping);
    void tauri.commands.wallpapers.releaseScene(token).catch(() => {});
   };
   if (abort.signal.aborted) {
    release();
    return;
   }
   mounted = mountWorkshopScene(
    target,
    name => tauri.commands.wallpapers.readSceneEntry(token, name),
    release,
    frameRate,
    () => {
     if (!abort.signal.aborted) notify.current();
    }
   );
   lease.ping = window.setInterval(() => {
    void tauri.commands.wallpapers.keepScene(token).catch(() => {
     if (abort.signal.aborted) return;
     mounted?.dispose();
     notify.current();
    });
   }, 20_000);
   sync();
   await mounted.ready;
   if (!abort.signal.aborted) ready.current?.();
  };
  void load().catch(() => {
   if (!abort.signal.aborted) {
    mounted?.dispose();
    notify.current();
   }
  });
  if (tauri.isTauri() && (pauseWhenInactive || pauseWhenHidden)) {
   void tauri.window
    .onActivityChanged(value => {
     if (value !== undefined) focused = value;
     if (pauseWhenHidden)
      void tauri.window.isMinimized().then(next => {
       if (!abort.signal.aborted && next !== undefined) {
        isMinimized = next;
        sync();
       }
      });
     sync();
    }, pauseWhenHidden)
    .then(fn => {
     if (abort.signal.aborted) fn();
     else unlisten = fn;
    });
  }
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onFocus);
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  return () => {
   abort.abort();
   mounted?.dispose();
   unlisten?.();
   window.removeEventListener('focus', onFocus);
   window.removeEventListener('blur', onFocus);
   document.removeEventListener('visibilitychange', sync);
   motion.removeEventListener('change', sync);
  };
 }, [url, frameRate, pauseWhenInactive, pauseWhenHidden]);
 return <div ref={host} data-workshop-scene-layer className="size-full" />;
}
