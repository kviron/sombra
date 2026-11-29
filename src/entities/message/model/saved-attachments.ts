import {useSyncExternalStore} from 'react';
import {tauri} from '@/shared/api/tauri';

const saved = new Map<string, string | undefined>();
const changes = new EventTarget();
const keyFor = (message: string, attachment: string) => `sombra-download:${JSON.stringify([message, attachment])}`;

function getSavedPath(key: string) {
 if (saved.has(key)) return saved.get(key);
 try {
  return localStorage.getItem(key) ?? undefined;
 } catch {
  return undefined;
 }
}

export function setSavedAttachment(message: string, attachment: string, path: string | undefined) {
 const key = keyFor(message, attachment);
 saved.set(key, path);
 try {
  if (path) localStorage.setItem(key, path);
  else localStorage.removeItem(key);
 } catch {
  // Keep the buttons available for this session if persistent storage is unavailable.
 }
 changes.dispatchEvent(new Event(key));
}

export function forgetSavedAttachment(message: string, attachment: string, path: string) {
 if (getSavedPath(keyFor(message, attachment)) === path) setSavedAttachment(message, attachment, undefined);
}

export function useSavedAttachment(message: string, attachment: string) {
 const key = keyFor(message, attachment);
 return useSyncExternalStore(
  listener => {
   changes.addEventListener(key, listener);
   return () => changes.removeEventListener(key, listener);
  },
  () => (tauri.isTauri() ? getSavedPath(key) : undefined)
 );
}
