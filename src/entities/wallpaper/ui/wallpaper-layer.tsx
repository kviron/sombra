import {useEffect, useRef, useState} from 'react';

export function WallpaperLayer({
 url,
 mime,
 source,
 groupId,
 filter,
 onError
}: {
 url: string;
 mime: string;
 source: string;
 groupId?: string;
 filter?: string;
 onError: () => void;
}) {
 const ref = useRef<HTMLVideoElement>(null);
 const [ready, setReady] = useState(false);
 const video = mime.startsWith('video/');
 useEffect(() => {
  const media = ref.current;
  if (!media) return;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const sync = () => (document.hidden || motion.matches ? media.pause() : void media.play().catch(() => {}));
  sync();
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  return () => {
   media.pause();
   document.removeEventListener('visibilitychange', sync);
   motion.removeEventListener('change', sync);
  };
 }, [url]);
 return (
  <div
   aria-hidden="true"
   data-app-background="custom"
   data-wallpaper-source={source}
   data-wallpaper-group={groupId}
   className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
  >
   {video ? (
    <video
     ref={ref}
     src={url}
     style={{filter}}
     muted
     playsInline
     loop
     preload="auto"
     className={ready ? 'size-full object-cover' : 'invisible size-full object-cover'}
     onError={onError}
     onLoadedData={() => setReady(true)}
    />
   ) : (
    <img alt="" src={url} style={{filter}} draggable={false} className="size-full object-cover" onError={onError} />
   )}
  </div>
 );
}
