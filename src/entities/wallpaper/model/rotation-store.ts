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
 const raw = useSyncExternalStore(
  subscribe,
  () => read(profile),
  () => null
 );
 return {raw, config: raw ? parseRotation(raw) : defaultRotation};
}

export function currentRotationConfig(profile: string) {
 return read(profile);
}

type Activation = {intent: symbol | undefined};
const activations = new Map<string, Activation>();
let authEpoch = 0;
const revisions = new Map<string, number>();
const revision = (profile: string) => revisions.get(profile) ?? 0;
const advance = (profile: string) => revisions.set(profile, revision(profile) + 1);
if (typeof window !== 'undefined') {
 window.addEventListener('authchange', () => {
  authEpoch += 1;
  activations.clear();
 });
 window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage) return;
  if (event.key === null) authEpoch += 1;
  else if (event.key.startsWith(prefix)) advance(event.key.slice(prefix.length));
 });
}

export function takeRotationActivation(profile: string) {
 const activation = activations.get(profile);
 activations.delete(profile);
 return activation;
}

export function setRotationConfig(profile: string, value: RotationConfig, activation?: Activation) {
 const enabling = value.enabled && !parseRotation(read(profile)).enabled;
 localStorage.setItem(keyFor(profile), JSON.stringify(value));
 advance(profile);
 if (!value.enabled) activations.delete(profile);
 else if (enabling && activation) activations.set(profile, activation);
 window.dispatchEvent(new Event(change));
}

/** Capture the queue the user actually agreed to stop, not a later edited/profile queue. */
export async function prepareRotationOverride(profile: string | undefined, confirm: () => Promise<boolean>) {
 const raw = read(profile);
 const config = parseRotation(raw);
 if (!profile || !config.enabled) return {requiresFrame: false, stop: () => {}};
 const epoch = authEpoch;
 const version = revision(profile);
 if (!(await confirm()) || epoch !== authEpoch || version !== revision(profile) || read(profile) !== raw) return;
 return {
  requiresFrame: true,
  stop: () => {
   if (epoch !== authEpoch || version !== revision(profile) || read(profile) !== raw) return;
   setRotationConfig(profile, {...config, enabled: false});
  }
 };
}

type RotationStatus = 'unavailable' | 'failed';
const statuses = new Map<string, RotationStatus>();

export function useRotationStatus(profile?: string) {
 return useSyncExternalStore(
  subscribe,
  () => (profile ? statuses.get(profile) : undefined),
  () => undefined
 );
}

export function setRotationStatus(profile: string, value: RotationStatus | undefined) {
 if (statuses.get(profile) === value) return;
 if (value) statuses.set(profile, value);
 else statuses.delete(profile);
 window.dispatchEvent(new Event(change));
}
