import {useSyncExternalStore} from 'react';
import {defaultRotation, parseRotation, type RotationConfig} from './rotation-policy';

const change = 'sombra:wallpaper-rotation';
const prefix = 'sombra.wallpaper.rotation.v1.';
const keyFor = (profile: string) => prefix + profile;

function subscribe(listener: () => void) {
 window.addEventListener(change, listener);
 window.addEventListener('storage', listener);
 return () => {
  window.removeEventListener(change, listener);
  window.removeEventListener('storage', listener);
 };
}

function read(profile?: string) {
 try {
  return profile ? localStorage.getItem(keyFor(profile)) : null;
 } catch {
  return null;
 }
}

export function useRotationConfig(profile?: string) {
 const raw = useSyncExternalStore(subscribe, () => read(profile), () => null);
 return {raw, config: raw ? parseRotation(raw) : defaultRotation};
}

export function currentRotationConfig(profile: string) {
 return read(profile);
}

export function setRotationConfig(profile: string, value: RotationConfig) {
 localStorage.setItem(keyFor(profile), JSON.stringify(value));
 window.dispatchEvent(new Event(change));
}

type RotationStatus = 'unavailable' | 'failed';
const statuses = new Map<string, RotationStatus>();

export function useRotationStatus(profile?: string) {
 return useSyncExternalStore(subscribe, () => profile ? statuses.get(profile) : undefined, () => undefined);
}

export function setRotationStatus(profile: string, value: RotationStatus | undefined) {
 if (statuses.get(profile) === value) return;
 if (value) statuses.set(profile, value);
 else statuses.delete(profile);
 window.dispatchEvent(new Event(change));
}
