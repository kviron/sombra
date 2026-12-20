export type WallpaperWebStats = {fps: number; width: number; height: number; backend: 'WGC' | 'PNG'};

const listeners = new Set<(value: WallpaperWebStats | null) => void>();
let active: Element | undefined;

export function subscribeWallpaperWebStats(listener: (value: WallpaperWebStats | null) => void) {
 listeners.add(listener);
 return () => {
  listeners.delete(listener);
  if (!listeners.size) active = undefined;
 };
}

export function createWallpaperWebStats(output: Element, backend: WallpaperWebStats['backend']) {
 let started = 0;
 let count = 0;
 let last = 0;
 return {
  frame(width?: number, height?: number, now = performance.now()) {
   if (!listeners.size || !width || !height || !output.closest('[data-wallpaper-transition="presented"]')) return;
   if (active !== output || !count || now - last > 1500) {
    active = output;
    started = now;
    count = 1;
    last = now;
    listeners.forEach(listener => listener(null));
    return;
   }
   count++;
   last = now;
   if (now - started < 900) return;
   const fps = Math.round(((count - 1) * 1000) / (now - started));
   started = now;
   count = 1;
   listeners.forEach(listener => listener({fps, width, height, backend}));
  },
  reset() {
   count = 0;
   if (active !== output) return;
   active = undefined;
   listeners.forEach(listener => listener(null));
  }
 };
}
