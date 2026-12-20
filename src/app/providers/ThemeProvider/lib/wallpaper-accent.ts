import {useSyncExternalStore} from 'react';
import {normalizeAccentColor} from './accent.ts';
import type {Theme} from './theme-context';

const preference = 'sombra.wallpaper-accent.v1.';
const event = 'sombra:wallpaper-accent';
let presented: {owner: symbol; profile: string; color: string | undefined} | undefined;
const notify = () => window.dispatchEvent(new Event(event));

function subscribe(listener: () => void) {
 window.addEventListener(event, listener);
 window.addEventListener('storage', listener);
 window.addEventListener('authchange', listener);
 return () => {
  window.removeEventListener(event, listener);
  window.removeEventListener('storage', listener);
  window.removeEventListener('authchange', listener);
 };
}

function enabled(profile: string) {
 try {
  return localStorage.getItem(preference + profile) === 'true';
 } catch {
  return false;
 }
}

export function useWallpaperAccentEnabled(profile?: string) {
 return useSyncExternalStore(
  subscribe,
  () => !!profile && enabled(profile),
  () => false
 );
}

export function setWallpaperAccentEnabled(profile: string, enabled: boolean) {
 if (enabled) localStorage.setItem(preference + profile, 'true');
 else localStorage.removeItem(preference + profile);
 notify();
}

export function reportPresentedAccent(owner: symbol, profile: string, color?: string) {
 if (presented?.owner === owner && presented.profile === profile && presented.color === color) return;
 presented = {owner, profile, color};
 notify();
}

export function clearPresentedAccent(owner: symbol) {
 if (presented?.owner === owner) {
  presented = undefined;
  notify();
 }
}

if (typeof window !== 'undefined')
 window.addEventListener('authchange', () => {
  presented = undefined;
  notify();
 });

export function useWallpaperAccent() {
 return useSyncExternalStore(
  subscribe,
  () => (presented && enabled(presented.profile) ? presented.color : undefined),
  () => undefined
 );
}

export function adaptWallpaperAccent(color: string | undefined, theme: Theme) {
 const hex = color && normalizeAccentColor(color);
 if (!hex) return null;
 let channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
 function luminance(values: number[]) {
  return values
   .map(v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)))
   .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
 }
 // Keep accent text/icons legible against the theme surface without changing the saved swatch.
 const background = theme === 'light' ? 0.92 : 0.025;
 for (let i = 0; i < 24; i++) {
  const l = luminance(channels);
  if ((Math.max(background, l) + 0.05) / (Math.min(background, l) + 0.05) >= 4.65) break;
  channels = channels.map(v => (theme === 'light' ? v * 0.9 : v + (1 - v) * 0.1));
 }
 return ('#' +
  channels
   .map(v =>
    Math.round(v * 255)
     .toString(16)
     .padStart(2, '0')
   )
   .join('')) as `#${string}`;
}
