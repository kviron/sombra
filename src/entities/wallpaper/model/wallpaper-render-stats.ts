type WgcTiming = {pointerUs: number; captureUs: number; postUs: number; canvasUs: number; ackUs: number};
export type WallpaperWebStats = {
 fps: number;
 width: number;
 height: number;
 backend: 'WGC' | 'PNG';
 p95?: WgcTiming;
};
const stages = ['pointerUs', 'captureUs', 'postUs', 'canvasUs', 'ackUs'] as const;
const maxTimingSamples = 144;

function percentiles(samples: WgcTiming[]): WgcTiming | undefined {
 if (!samples.length) return;
 const rank = Math.ceil(samples.length * 0.95) - 1;
 return Object.fromEntries(
  stages.map(stage => [stage, samples.map(sample => sample[stage]).sort((a, b) => a - b)[rank]])
 ) as WgcTiming;
}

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
 const timings: WgcTiming[] = [];
 const clear = () => {
  count = 0;
  timings.length = 0;
 };
 return {
  enabled: () => listeners.size > 0,
  frame(width?: number, height?: number, now = performance.now(), timing?: WgcTiming) {
   if (!listeners.size || !width || !height || !output.closest('[data-wallpaper-transition="presented"]')) return;
   if (active !== output || !count || now - last > 1500) {
    active = output;
    clear();
    started = now;
    count = 1;
    last = now;
    listeners.forEach(listener => listener(null));
    return;
   }
   count++;
   if (
    timing &&
    timings.length < maxTimingSamples &&
    stages.every(stage => Number.isFinite(timing[stage]) && timing[stage] >= 0)
   )
    timings.push(timing);
   last = now;
   if (now - started < 900) return;
   const fps = Math.round(((count - 1) * 1000) / (now - started));
   started = now;
   count = 1;
   const p95 = percentiles(timings);
   timings.length = 0;
   listeners.forEach(listener => listener({fps, width, height, backend, ...(p95 && {p95})}));
  },
  reset() {
   clear();
   if (active !== output) return;
   active = undefined;
   listeners.forEach(listener => listener(null));
  }
 };
}
