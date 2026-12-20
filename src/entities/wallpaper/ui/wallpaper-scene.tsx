import {useEffect, useRef} from 'react';
import {tauri} from '@/shared/api';
import {shouldPauseWallpaper} from '../model/playback-policy';
import {mountWorkshopScene} from '../model/scene-frame';
import {sceneByteLimit} from '../model/scene-format';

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
   if (!url.startsWith('blob:')) throw new Error('Expected local scene bytes');
   const data = await (await fetch(url, {signal: abort.signal})).blob();
   if (!data.size || data.size > sceneByteLimit || abort.signal.aborted) throw new Error('Invalid scene package');
   const bytes = await data.arrayBuffer();
   if (abort.signal.aborted) return;
   mounted = mountWorkshopScene(target, bytes, frameRate, () => {
    if (!abort.signal.aborted) notify.current();
   });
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
