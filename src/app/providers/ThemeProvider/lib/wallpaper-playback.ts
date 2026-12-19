import {useSyncExternalStore} from 'react';

const key = 'sombra.wallpaper.playback.v1';
export const defaultWallpaperPlayback = {brightness: 90, saturation: 100};
type Playback = typeof defaultWallpaperPlayback;
const listeners = new Set<() => void>();
function normalize(value: unknown, fallback: number): number {
 return typeof value === 'number' && Number.isFinite(value) ? Math.min(150, Math.max(0, Math.round(value))) : fallback;
}
function restore(): Playback {
 try {
  const value = JSON.parse(localStorage.getItem(key) ?? '{}');
  return {
   brightness: normalize(value?.brightness, defaultWallpaperPlayback.brightness),
   saturation: normalize(value?.saturation, defaultWallpaperPlayback.saturation)
  };
 } catch {
  return defaultWallpaperPlayback;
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
 current = {
  brightness: normalize(value.brightness, defaultWallpaperPlayback.brightness),
  saturation: normalize(value.saturation, defaultWallpaperPlayback.saturation)
 };
 try {
  localStorage.setItem(key, JSON.stringify(current));
 } catch {
  /* live settings still work */
 }
 listeners.forEach(fn => fn());
}
