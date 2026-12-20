import {useSyncExternalStore} from 'react';
import {normalizeWallpaperPause, type WallpaperPausePreferences} from '@/entities/wallpaper';

const key = 'sombra.wallpaper.playback.v1';
type Playback = WallpaperPausePreferences & {
 brightness: number;
 saturation: number;
 frameRate: 0 | 15 | 30 | 60;
 showRenderStats: boolean;
 audioReactive: boolean;
 mediaMetadata: boolean;
};
export const defaultWallpaperPlayback: Playback = {
 brightness: 65,
 saturation: 100,
 frameRate: 0,
 showRenderStats: false,
 audioReactive: true,
 mediaMetadata: true,
 ...normalizeWallpaperPause()
};
const listeners = new Set<() => void>();
function normalizePercent(value: unknown, fallback: number): number {
 return typeof value === 'number' && Number.isFinite(value) ? Math.min(150, Math.max(0, Math.round(value))) : fallback;
}
function normalize(value?: Partial<Playback>): Playback {
 const frameRate = value?.frameRate;
 return {
  brightness: normalizePercent(value?.brightness, defaultWallpaperPlayback.brightness),
  saturation: normalizePercent(value?.saturation, defaultWallpaperPlayback.saturation),
  frameRate: frameRate === 15 || frameRate === 30 || frameRate === 60 ? frameRate : 0,
  showRenderStats: value?.showRenderStats === true,
  audioReactive: value?.audioReactive === true,
  mediaMetadata: value?.mediaMetadata === true,
  ...normalizeWallpaperPause(value)
 };
}
function restore(): Playback {
 try {
  const saved = localStorage.getItem(key);
  return saved === null ? defaultWallpaperPlayback : normalize(JSON.parse(saved));
 } catch {
  // An unreadable preference is not a new opt-in.
  return {...defaultWallpaperPlayback, audioReactive: false, mediaMetadata: false};
 }
}
let current = restore();
function subscribe(fn: () => void) {
 listeners.add(fn);
 return () => {
  listeners.delete(fn);
 };
}
if (typeof window !== 'undefined') {
 window.addEventListener('storage', event => {
  if (event.key !== key && event.key !== null) return;
  current = restore();
  listeners.forEach(fn => fn());
 });
}
export function useWallpaperPlayback() {
 return useSyncExternalStore(
  subscribe,
  () => current,
  () => defaultWallpaperPlayback
 );
}
export function setWallpaperPlayback(value: Playback) {
 current = normalize(value);
 try {
  localStorage.setItem(key, JSON.stringify(current));
 } catch {
  /* live settings still work */
 }
 listeners.forEach(fn => fn());
}
