import {useEffect, useRef, useState} from 'react';
import {tauri} from '@/shared/api';
import {
 acceptsWallpaperStats,
 createWallpaperWebStats,
 watchWallpaperStatsEnabled
} from '../model/wallpaper-render-stats';
import {sceneMime} from '../model/scene-format';
import {WallpaperScene} from './wallpaper-scene';
import {workshopWebMime} from '../model/web-wallpaper';
import {WallpaperWeb} from './wallpaper-web';
import {shouldPauseWallpaper} from '../model/playback-policy';
import {nextWallpaperFrameTime, wallpaperCanvasSize} from '../model/video-frame-pacing';

export function WallpaperLayer({
 url,
 mime,
 source,
 groupId,
 filter,
 frameRate = 0,
 audioReactive = false,
 mediaMetadata = false,
 pauseWhenInactive = false,
 assetId,
 pauseWhenHidden = true,
 onReady,
 onError
}: {
 url: string;
 mime: string;
 source: string;
 groupId?: string;
 filter?: string;
 frameRate?: number;
 audioReactive?: boolean;
 mediaMetadata?: boolean;
 pauseWhenInactive?: boolean;
 assetId?: string;
 pauseWhenHidden?: boolean;
 onReady?: () => void;
 onError: (reason?: Error) => void;
}) {
 const ref = useRef<HTMLVideoElement>(null);
 const canvasRef = useRef<HTMLCanvasElement>(null);
 const [ready, setReady] = useState(false);
 const [sampled, setSampled] = useState(false);
 const video = mime.startsWith('video/');
 useEffect(() => {
  const media = ref.current;
  if (!media) return;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const native = tauri.isTauri();
  let focused = document.hasFocus();
  let minimized = false;
  let disposed = false;
  let readingMinimized = false;
  let refreshQueued = false;
  let detach: (() => void) | undefined;
  const sync = () => {
   if (disposed) return;
   if (
    shouldPauseWallpaper(
     {pauseWhenInactive, pauseWhenHidden},
     {focused, hidden: document.hidden || minimized, reducedMotion: motion.matches}
    )
   )
    media.pause();
   else if (media.paused) void media.play().catch(() => {});
  };
  async function refreshMinimized() {
   if (disposed || !native || !pauseWhenHidden) return;
   if (readingMinimized) {
    refreshQueued = true;
    return;
   }
   readingMinimized = true;
   do {
    refreshQueued = false;
    const next = await tauri.window.isMinimized();
    if (!disposed && next !== undefined && next !== minimized) {
     minimized = next;
     sync();
    }
   } while (!disposed && refreshQueued);
   readingMinimized = false;
  }
  const onVisibility = () => {
   sync();
   void refreshMinimized();
  };
  const onBrowserFocus = () => {
   focused = document.hasFocus();
   onVisibility();
  };
  if (native && (pauseWhenHidden || pauseWhenInactive)) {
   void tauri.window
    .onActivityChanged(value => {
     if (value !== undefined) focused = value;
     onVisibility();
    }, pauseWhenHidden)
    .then(unlisten => {
     if (disposed) unlisten();
     else detach = unlisten;
    });
   void refreshMinimized();
  }
  sync();
  document.addEventListener('visibilitychange', onVisibility);
  motion.addEventListener('change', sync);
  if (pauseWhenInactive || (native && pauseWhenHidden)) {
   window.addEventListener('focus', onBrowserFocus);
   window.addEventListener('blur', onBrowserFocus);
  }
  return () => {
   disposed = true;
   media.pause();
   detach?.();
   document.removeEventListener('visibilitychange', onVisibility);
   motion.removeEventListener('change', sync);
   window.removeEventListener('focus', onBrowserFocus);
   window.removeEventListener('blur', onBrowserFocus);
  };
 }, [url, pauseWhenInactive, pauseWhenHidden]);

 useEffect(() => {
  const media = ref.current;
  if (
   !media ||
   sampled ||
   typeof media.requestVideoFrameCallback !== 'function' ||
   typeof media.cancelVideoFrameCallback !== 'function'
  )
   return;
  const stats = createWallpaperWebStats(media, 'Video');
  let callbackId: number | undefined;
  let enabled = false;
  function stop() {
   if (callbackId !== undefined) media?.cancelVideoFrameCallback(callbackId);
   callbackId = undefined;
   stats.reset();
  }
  function queue() {
   if (enabled && callbackId === undefined && media && !media.paused && !document.hidden)
    callbackId = media.requestVideoFrameCallback((now, frame) => {
     callbackId = undefined;
     if (acceptsWallpaperStats(media)) stats.frame(frame.width, frame.height, now, undefined, frame.presentedFrames);
     else stats.reset();
     queue();
    });
  }
  const unsubscribe = watchWallpaperStatsEnabled(value => {
   enabled = value;
   if (value) queue();
   else stop();
  });
  const visibility = () => (document.hidden ? stop() : queue());
  media.addEventListener('playing', queue);
  media.addEventListener('pause', stop);
  document.addEventListener('visibilitychange', visibility);
  return () => {
   unsubscribe();
   stop();
   media.removeEventListener('playing', queue);
   media.removeEventListener('pause', stop);
   document.removeEventListener('visibilitychange', visibility);
  };
 }, [url, sampled]);

 useEffect(() => {
  const media = ref.current;
  const canvas = canvasRef.current;
  if (
   !frameRate ||
   !media ||
   !canvas ||
   typeof media.requestVideoFrameCallback !== 'function' ||
   typeof media.cancelVideoFrameCallback !== 'function'
  )
   return;
  const ctx = canvas.getContext('2d', {alpha: false});
  if (!ctx) return;
  const stats = createWallpaperWebStats(canvas, 'Video');
  const interval = 1000 / frameRate;
  let callbackId: number | undefined;
  let stopped = false;
  let hasFrame = false;
  let due = Number.NEGATIVE_INFINITY;

  function stop() {
   stopped = true;
   stats.reset();
   if (callbackId !== undefined) media?.cancelVideoFrameCallback(callbackId);
   if (hasFrame) setSampled(false);
  }

  function draw(now: number) {
   if (!media || !canvas || !ctx || stopped || media.readyState < 2 || !media.videoWidth || !media.videoHeight) return;
   const next = nextWallpaperFrameTime(now, due, interval);
   if (next === undefined) return;
   due = next;
   try {
    const {width, height} = wallpaperCanvasSize(media.videoWidth, media.videoHeight);
    if (canvas.width !== width || canvas.height !== height) {
     canvas.width = width;
     canvas.height = height;
    }
    ctx.drawImage(media, 0, 0, width, height);
    if (!media.paused && acceptsWallpaperStats(canvas)) stats.frame(width, height, now);
    if (!hasFrame) {
     hasFrame = true;
     setSampled(true);
    }
   } catch {
    // The original video always remains available (for example if canvas loses its context).
    stop();
   }
  }
  function frame(now: number) {
   draw(now);
   if (!stopped) callbackId = media?.requestVideoFrameCallback(frame);
  }
  const firstFrame = () => draw(performance.now());
  firstFrame();
  media.addEventListener('loadeddata', firstFrame);
  canvas.addEventListener('contextlost', stop);
  media.addEventListener('pause', stats.reset);
  if (!stopped) callbackId = media.requestVideoFrameCallback(frame);
  return () => {
   stop();
   media.removeEventListener('loadeddata', firstFrame);
   canvas.removeEventListener('contextlost', stop);
   media.removeEventListener('pause', stats.reset);
  };
 }, [frameRate, url]);

 return (
  <div
   aria-hidden="true"
   data-app-background="custom"
   data-wallpaper-source={source}
   data-wallpaper-group={groupId}
   className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
  >
   {mime === sceneMime ? (
    <div style={{filter}} className="size-full">
     <WallpaperScene
      url={url}
      frameRate={frameRate}
      pauseWhenInactive={pauseWhenInactive}
      pauseWhenHidden={pauseWhenHidden}
      onReady={onReady}
      onError={onError}
     />
    </div>
   ) : mime === workshopWebMime ? (
    <div style={{filter}} className="relative size-full">
     <WallpaperWeb
      url={url}
      assetId={assetId}
      frameRate={frameRate}
      audioReactive={audioReactive}
      mediaMetadata={mediaMetadata}
      pauseWhenInactive={pauseWhenInactive}
      pauseWhenHidden={pauseWhenHidden}
      onReady={onReady}
      onError={onError}
     />
    </div>
   ) : video ? (
    <div style={{filter}} className="relative size-full">
     <video
      data-wallpaper-video={assetId}
      crossOrigin="anonymous"
      ref={ref}
      src={url}
      muted
      playsInline
      loop
      preload="auto"
      className={ready ? 'size-full object-cover' : 'invisible size-full object-cover'}
      onError={() => onError()}
      onLoadedData={() => {
       setReady(true);
       onReady?.();
      }}
     />
     {!!frameRate && (
      <canvas
       ref={canvasRef}
       data-wallpaper-sampled={sampled || undefined}
       className={
        sampled ? 'absolute inset-0 size-full object-cover' : 'invisible absolute inset-0 size-full object-cover'
       }
      />
     )}
    </div>
   ) : (
    <img
     alt=""
     src={url}
     style={{filter}}
     draggable={false}
     className="size-full object-cover"
     onLoad={onReady}
     onError={() => onError()}
    />
   )}
  </div>
 );
}
