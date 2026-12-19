import {useEffect, useRef, useState} from 'react';
import {nextWallpaperFrameTime, wallpaperCanvasSize} from '../model/video-frame-pacing';

export function WallpaperLayer({
 url,
 mime,
 source,
 groupId,
 filter,
 frameRate = 0,
 pauseWhenInactive = false,
 onError
}: {
 url: string;
 mime: string;
 source: string;
 groupId?: string;
 filter?: string;
 frameRate?: number;
 pauseWhenInactive?: boolean;
 onError: () => void;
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
  const sync = () => {
   if (document.hidden || motion.matches || (pauseWhenInactive && !document.hasFocus())) media.pause();
   else void media.play().catch(() => {});
  };
  sync();
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  if (pauseWhenInactive) {
   window.addEventListener('focus', sync);
   window.addEventListener('blur', sync);
  }
  return () => {
   media.pause();
   document.removeEventListener('visibilitychange', sync);
   motion.removeEventListener('change', sync);
   if (pauseWhenInactive) {
    window.removeEventListener('focus', sync);
    window.removeEventListener('blur', sync);
   }
  };
 }, [url, pauseWhenInactive]);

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
  const interval = 1000 / frameRate;
  let callbackId: number | undefined;
  let stopped = false;
  let hasFrame = false;
  let due = Number.NEGATIVE_INFINITY;

  function stop() {
   stopped = true;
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
  if (!stopped) callbackId = media.requestVideoFrameCallback(frame);
  return () => {
   stop();
   media.removeEventListener('loadeddata', firstFrame);
   canvas.removeEventListener('contextlost', stop);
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
   {video ? (
    <div style={{filter}} className="relative size-full">
     <video
      ref={ref}
      src={url}
      muted
      playsInline
      loop
      preload="auto"
      className={ready ? 'size-full object-cover' : 'invisible size-full object-cover'}
      onError={onError}
      onLoadedData={() => setReady(true)}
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
    <img alt="" src={url} style={{filter}} draggable={false} className="size-full object-cover" onError={onError} />
   )}
  </div>
 );
}
