import {useState, useSyncExternalStore, type ReactNode} from 'react';
import {WallpaperLayer} from '@/entities/wallpaper';
import {useWallpaperPlayback} from '../lib/wallpaper-playback';

const motionPreference = '(prefers-reduced-motion: reduce)';
function subscribe(listener: () => void) {
 const motion = window.matchMedia(motionPreference);
 motion.addEventListener('change', listener);
 return () => motion.removeEventListener('change', listener);
}
const reduceMotion = () => window.matchMedia(motionPreference).matches;

export function BundledBackground({
 poster,
 video,
 preview,
 fallback
}: {
 poster: string;
 video?: {url: string; mime: string};
 preview: boolean;
 fallback: ReactNode;
}) {
 const playback = useWallpaperPlayback();
 const reduced = useSyncExternalStore(subscribe, reduceMotion, () => true);
 const [posterStatus, setPosterStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
 const [videoFailed, setVideoFailed] = useState(false);
 const filter = `brightness(${playback.brightness}%) saturate(${playback.saturation}%)`;
 if (posterStatus === 'failed') return fallback;
 return (
  <div
   aria-hidden="true"
   data-app-background="bundled"
   className="pointer-events-none absolute inset-0 isolate -z-10 overflow-hidden"
  >
   <img
    data-bundled-wallpaper-poster
    alt=""
    src={poster}
    draggable={false}
    style={{filter}}
    className="absolute inset-0 size-full object-cover"
    onLoad={() => setPosterStatus('ready')}
    onError={() => setPosterStatus('failed')}
   />
   {posterStatus === 'ready' && video && !reduced && !preview && !videoFailed && (
    <div className="absolute inset-0 isolate">
     <WallpaperLayer
      url={video.url}
      mime={video.mime}
      source="bundled-loop"
      filter={filter}
      frameRate={playback.frameRate}
      pauseWhenInactive={playback.pauseWhenInactive}
      pauseWhenHidden={playback.pauseWhenHidden}
      onError={() => setVideoFailed(true)}
     />
    </div>
   )}
  </div>
 );
}
