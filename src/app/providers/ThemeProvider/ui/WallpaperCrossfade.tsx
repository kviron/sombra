import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {WallpaperLayer} from '@/entities/wallpaper';

export type WallpaperCandidate = {
 key: string;
 url: string;
 mime: string;
 assetId?: string;
 source: string;
 groupId?: string;
 accent?: string;
 retain?: () => (() => void) | undefined;
 confirm?: () => Promise<boolean>;
 reject?: (reason?: Error) => void;
};

type Layers = {shown?: WallpaperCandidate; fading?: WallpaperCandidate};
const fadeMs = 220;

export function WallpaperCrossfade({
 candidate,
 standby,
 keepWhilePending,
 fallback,
 filter,
 frameRate,
 audioReactive = false,
 mediaMetadata = false,
 pauseWhenInactive,
 pauseWhenHidden,
 onError,
 onPresented
}: {
 candidate?: WallpaperCandidate;
 standby?: WallpaperCandidate;
 keepWhilePending: boolean;
 fallback: ReactNode;
 filter: string;
 frameRate: number;
 audioReactive?: boolean;
 mediaMetadata?: boolean;
 pauseWhenInactive: boolean;
 pauseWhenHidden: boolean;
 onError: (key: string) => void;
 onPresented?: (item?: WallpaperCandidate) => void;
}) {
 const [layers, setLayers] = useState<Layers>({});
 useLayoutEffect(() => onPresented?.(layers.shown), [layers.shown, onPresented]);
 const current = useRef({candidate, standby});
 const leases = useRef(new Map<string, () => void>());
 const relativeLayers = [
  layers.fading,
  layers.shown,
  candidate?.key !== layers.shown?.key && candidate?.key !== layers.fading?.key ? candidate : undefined,
  standby && ![candidate?.key, layers.shown?.key, layers.fading?.key].includes(standby.key) ? standby : undefined
 ].filter((item): item is WallpaperCandidate => !!item);

 useLayoutEffect(() => {
  current.current = {candidate, standby};
  if (candidate && candidate.key === layers.fading?.key) void present(candidate);
  if (!candidate && !keepWhilePending) setLayers(previous => (previous.shown || previous.fading ? {} : previous));
  const keys = new Set(relativeLayers.map(item => item.key));
  for (const [key, dispose] of leases.current) {
   if (!keys.has(key)) {
    dispose();
    leases.current.delete(key);
   }
  }
  for (const item of relativeLayers) {
   if (leases.current.has(item.key)) continue;
   const release = item.retain?.();
   if (release) leases.current.set(item.key, release);
  }
 });
 useLayoutEffect(
  () => () => {
   for (const dispose of leases.current.values()) dispose();
   leases.current.clear();
  },
  []
 );
 useEffect(() => {
  if (!layers.fading) return;
  const timer = window.setTimeout(() => setLayers(previous => ({shown: previous.shown})), fadeMs);
  return () => window.clearTimeout(timer);
 }, [layers.fading, layers.shown]);

 async function present(item: WallpaperCandidate) {
  if (current.current.candidate?.key !== item.key && current.current.standby?.key !== item.key) return;
  if (item.confirm && !(await item.confirm())) return;
  // Only the visible-priority candidate can replace an already presented layer.
  if (current.current.candidate?.key !== item.key) return;
  setLayers(previous =>
   previous.shown?.key === item.key
    ? previous
    : {
       shown: item,
       fading: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? undefined : previous.shown
      }
  );
 }
 function fail(item: WallpaperCandidate, reason?: Error) {
  // A candidate may fail before its first frame, while the older layer stays mounted.
  item.reject?.(reason);
  onError(item.key);
  setLayers(previous => (previous.shown?.key !== item.key ? previous : {shown: previous.fading}));
 }

 return (
  <>
   {!layers.shown && fallback}
   <div data-wallpaper-crossfade className="pointer-events-none absolute inset-0 isolate -z-10">
    {relativeLayers.map(item => {
     const fading = item.key === layers.fading?.key;
     const shown = item.key === layers.shown?.key;
     return (
      <div
       key={item.key}
       data-wallpaper-transition={
        fading ? 'previous' : shown ? 'presented' : item.key === standby?.key ? 'standby' : 'pending'
       }
       className="pointer-events-none absolute inset-0 transition-opacity duration-[220ms] motion-reduce:transition-none"
       style={{
        opacity: shown || fading ? 1 : 0,
        zIndex: fading ? 0 : shown ? 1 : 2,
        transitionDuration: shown && !layers.fading ? '0ms' : undefined
       }}
      >
       <WallpaperLayer
        url={item.url}
        mime={item.mime}
        assetId={item.assetId}
        source={item.source}
        groupId={item.groupId}
        filter={filter}
        frameRate={frameRate}
        audioReactive={audioReactive && shown && !fading}
        mediaMetadata={mediaMetadata && shown && !fading}
        pauseWhenInactive={pauseWhenInactive}
        pauseWhenHidden={pauseWhenHidden}
        onReady={() => void present(item)}
        onError={reason => fail(item, reason)}
       />
      </div>
     );
    })}
   </div>
  </>
 );
}
