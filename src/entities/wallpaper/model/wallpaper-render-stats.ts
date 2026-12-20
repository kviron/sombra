import type {tauri} from '@/shared/api';

type NativeWgcTiming = Exclude<Awaited<ReturnType<typeof tauri.commands.wallpapers.readWebWgc>>, {idle: true} | null>;
type ProducerSample = NonNullable<NativeWgcTiming['producer']>;
type WgcTiming = {
 pointerUs: number;
 captureUs: number;
 postUs: number;
 alphaUs: number;
 dispatchUs: number;
 copyUs: number;
 scriptPostUs: number;
 canvasUs: number;
 ackUs: number;
 requestUs: number;
 idleUs: number;
};
type WgcSample = WgcTiming & {producer?: ProducerSample};
export type WallpaperWebStats = {
 fps: number;
 width: number;
 height: number;
 backend: 'WGC' | 'PNG' | 'Video' | 'Scene';
 p95?: WgcTiming;
 producer?: {fps: number; readbackP95Us: number};
};
const stages = [
 'pointerUs',
 'captureUs',
 'postUs',
 'alphaUs',
 'dispatchUs',
 'copyUs',
 'scriptPostUs',
 'canvasUs',
 'ackUs',
 'requestUs',
 'idleUs'
] as const;
const maxTimingSamples = 144;

function percentiles(samples: WgcTiming[]): WgcTiming | undefined {
 if (!samples.length) return;
 const rank = Math.ceil(samples.length * 0.95) - 1;
 return Object.fromEntries(
  stages.map(stage => [stage, samples.map(sample => sample[stage]).sort((a, b) => a - b)[rank]])
 ) as WgcTiming;
}

function summarizeProducer(samples: WgcSample[]): WallpaperWebStats['producer'] {
 let first: ProducerSample | undefined;
 let last: ProducerSample | undefined;
 const readbackUs: number[] = [];
 for (const {producer} of samples) {
  if (
   !producer ||
   ![producer.epoch, producer.sequence, producer.receivedUs, producer.readbackUs].every(
    value => Number.isSafeInteger(value) && value >= 0
   )
  )
   continue;
  if (last && producer.epoch === last.epoch && producer.sequence === last.sequence) continue;
  if (
   !last ||
   producer.epoch !== last.epoch ||
   producer.sequence < last.sequence ||
   producer.receivedUs <= last.receivedUs
  ) {
   first = producer;
   readbackUs.length = 0;
  }
  last = producer;
  readbackUs.push(producer.readbackUs);
 }
 if (!first || !last || readbackUs.length < 2) return;
 readbackUs.sort((a, b) => a - b);
 return {
  // The slot replaces old captures; sequence deltas count callbacks, not displayed frames.
  fps: Math.round(((last.sequence - first.sequence) * 1_000_000) / (last.receivedUs - first.receivedUs)),
  readbackP95Us: readbackUs[Math.ceil(readbackUs.length * 0.95) - 1]
 };
}

const listeners = new Set<(value: WallpaperWebStats | null) => void>();
let active: Element | undefined;

const availability = new Set<(enabled: boolean) => void>();

export function watchWallpaperStatsEnabled(listener: (enabled: boolean) => void) {
 availability.add(listener);
 listener(listeners.size > 0);
 return () => {
  availability.delete(listener);
 };
}

export function acceptsWallpaperStats(output: Element) {
 return (
  listeners.size > 0 &&
  !(typeof document !== 'undefined' && document.hidden) &&
  !!output.closest('[data-wallpaper-transition="presented"]')
 );
}

function clearWallpaperStats(output: Element) {
 if (active !== output) return;
 active = undefined;
 listeners.forEach(listener => listener(null));
}

export function reportSceneWallpaperStats(
 output: Element,
 stats?: Omit<WallpaperWebStats, 'backend' | 'p95' | 'producer'>
) {
 if (!stats || !acceptsWallpaperStats(output)) {
  clearWallpaperStats(output);
  return;
 }
 active = output;
 listeners.forEach(listener => listener({...stats, backend: 'Scene'}));
}

export function subscribeWallpaperWebStats(listener: (value: WallpaperWebStats | null) => void) {
 listeners.add(listener);
 if (listeners.size === 1) availability.forEach(notify => notify(true));
 return () => {
  listeners.delete(listener);
  if (!listeners.size) {
   active = undefined;
   availability.forEach(notify => notify(false));
  }
 };
}

export function createWallpaperWebStats(output: Element, backend: WallpaperWebStats['backend']) {
 let started = 0;
 let count = 0;
 let last = 0;
 let previousPresented: number | undefined;
 const timings: WgcSample[] = [];
 const clear = () => {
  count = 0;
  timings.length = 0;
 };
 return {
  enabled: () => listeners.size > 0,
  frame(width?: number, height?: number, now = performance.now(), timing?: WgcSample, presented?: number) {
   if (!width || !height || !acceptsWallpaperStats(output)) return;
   const delta = presented === undefined || previousPresented === undefined ? 1 : presented - previousPresented;
   previousPresented = presented;
   if (delta === 0) return;
   if (active !== output || !count || now - last > 1500 || delta < 0) {
    active = output;
    clear();
    started = now;
    count = 1;
    last = now;
    listeners.forEach(listener => listener(null));
    return;
   }
   count += delta;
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
   const producer = backend === 'WGC' ? summarizeProducer(timings) : undefined;
   timings.length = 0;
   listeners.forEach(listener =>
    listener({fps, width, height, backend, ...(p95 && {p95}), ...(producer && {producer})})
   );
  },
  reset() {
   clear();
   previousPresented = undefined;
   clearWallpaperStats(output);
  }
 };
}
