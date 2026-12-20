import {useSyncExternalStore} from 'react';
import type {SteamWorkshopItem, WallpaperCatalog} from '@/shared/types';

export function boundedCatalogCache<T>(ttl: number, limit: number, now = Date.now) {
 const entries = new Map<string, {value: T; expires: number}>();
 return {
  get(key: string) {
   const candidate = entries.get(key);
   if (!candidate) return;
   if (candidate.expires > now()) return candidate.value;
   entries.delete(key);
  },
  set(key: string, value: T) {
   entries.delete(key);
   entries.set(key, {value, expires: now() + ttl});
   if (entries.size > limit) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
   }
  },
  delete(key: string) {
   entries.delete(key);
  },
  clear() {
   entries.clear();
  }
 };
}

// Warm UI only: never store raw account credentials, asset bytes, pagination tokens or paths
// beyond the display snapshot already returned by the native catalog.
export const localCatalogCache = boundedCatalogCache<WallpaperCatalog | null>(30_000, 8);
export const remoteCatalogCache = boundedCatalogCache<SteamWorkshopItem[]>(30_000, 12);
let epoch = 0;
const listeners = new Set<() => void>();
const getEpoch = () => epoch;
const subscribe = (listener: () => void) => {
 listeners.add(listener);
 return () => {
  listeners.delete(listener);
 };
};
let localRevision = 0;
let mutating = 0;
const localListeners = new Set<() => void>();
const subscribeLocal = (listener: () => void) => {
 localListeners.add(listener);
 return () => {
  localListeners.delete(listener);
 };
};
export const getLocalCatalogRevision = () => localRevision;
export const localCatalogIsChanging = () => mutating > 0;
export function invalidateLocalCatalog() {
 localRevision += 1;
 localCatalogCache.clear();
 for (const listener of localListeners) listener();
}
export async function changeLocalCatalog<T>(mutation: () => Promise<T>) {
 mutating += 1;
 invalidateLocalCatalog();
 try {
  return await mutation();
 } finally {
  mutating -= 1;
  invalidateLocalCatalog();
 }
}
export function useLocalCatalogRevision() {
 return useSyncExternalStore(subscribeLocal, getLocalCatalogRevision, getLocalCatalogRevision);
}
function reset() {
 epoch += 1;
 invalidateLocalCatalog();
 remoteCatalogCache.clear();
 for (const listener of listeners) listener();
}
if (typeof window !== 'undefined') window.addEventListener('authchange', reset);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('authchange', reset));

export function useCatalogCacheEpoch() {
 return useSyncExternalStore(subscribe, getEpoch, getEpoch);
}

export const scopedCatalogKey = (...identity: string[]) => JSON.stringify([epoch, ...identity]);
