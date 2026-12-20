import {useEffect, useRef} from 'react';
import {tauri} from '@/shared/api';

/** The isolated browser has no Sombra UI channel: only its bounded raster frames arrive here. */
export function WallpaperWebRuntime({token, frameRate, paused, onReady, onError}: {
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
  let alive = true;
  let scheduled = 0;
  let ready = false;
  let working = false;
  let pausedInBrowser = false;
  let next = -Infinity;
  let shown: string | undefined;
  let loading: string | undefined;
  const revoke = (url?: string) => {if (url) URL.revokeObjectURL(url);};
  const frame = async (now: number) => {
   if (!alive || working) return;
   working = true;
   try {
    const policy = current.current;
    const pause = ready && policy.paused;
    if (pausedInBrowser !== pause) {
     await tauri.commands.wallpapers.pauseWebRuntime(token, pause);
     pausedInBrowser = pause;
     if (!alive) return;
    }
    if (!pause && now >= next) {
     next = now + (policy.frameRate ? 1000 / policy.frameRate : 0);
     const bytes = await tauri.commands.wallpapers.readWebFrame(token);
     if (!alive) return;
     loading = URL.createObjectURL(new Blob([bytes], {type: 'image/png'}));
     img.src = loading;
     await img.decode();
     if (!alive) return;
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
   wake.current = null;
   cancelAnimationFrame(scheduled);
   img.removeAttribute('src');
   revoke(loading);
   revoke(shown);
  };
 }, [token]);
 useEffect(() => {wake.current?.();}, [paused]);

 return <img ref={image} alt="" draggable={false} aria-hidden="true" data-wallpaper-web-runtime
  className="pointer-events-none absolute inset-0 size-full select-none object-cover"/>;
}
