import {sceneMime} from './scene-format.ts';
import {workshopWebMime} from './web-wallpaper.ts';

export const assetLimit = 32 * 1024 * 1024;
export const cacheLimit = 256 * 1024 * 1024;
export const accept = 'image/png,image/jpeg,image/webp,video/mp4,video/webm';
const media = new Set(accept.split(','));
export type Asset = {
 id: string;
 mime: string;
 source: 'desktop' | 'web';
 stream?: boolean;
 workshopId?: string;
 rotationKey?: string;
 accent?: string;
};
export type Selection = {mode: 'custom'; asset: Asset} | {mode: 'none'};
export const appScope = 'app';
export const groupScope = (server: string, account: string, group: string) => JSON.stringify([server, account, group]);

export function parseSelection(raw: string | null): Selection | undefined {
 if (!raw) return;
 try {
  const value = JSON.parse(raw);
  if (value?.mode === 'none') return {mode: 'none'};
  const a = value?.asset;
  if (
   value?.mode === 'custom' &&
   typeof a?.id === 'string' &&
   /^[a-f0-9]{32}$/.test(a.id) &&
   (media.has(a.mime) || (a.source === 'desktop' && (a.mime === sceneMime || a.mime === workshopWebMime))) &&
   (a.source === 'web' || a.source === 'desktop')
  )
   return {
    mode: 'custom',
    asset: {
     id: a.id,
     mime: a.mime,
     source: a.source,
     ...(typeof a.accent === 'string' && /^#[0-9a-f]{6}$/.test(a.accent) ? {accent: a.accent} : {}),
     ...(a.source === 'desktop' && typeof a.workshopId === 'string' && /^[0-9]{1,20}$/.test(a.workshopId)
      ? {workshopId: a.workshopId}
      : {}),
     ...(a.source === 'desktop' && typeof a.rotationKey === 'string' && /^[0-9a-f]{64}$/.test(a.rotationKey)
      ? {rotationKey: a.rotationKey}
      : {}),
     ...(a.stream === true && a.source === 'desktop' && a.mime.startsWith('video/') ? {stream: true} : {})
    }
   };
 } catch {
  /* Missing or old values mean default. */
 }
}

export function sniff(data: Uint8Array) {
 const has = (at: number, sig: number[]) => sig.every((value, i) => data[at + i] === value);
 if (has(0, [137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
 if (has(0, [255, 216, 255])) return 'image/jpeg';
 if (has(0, [82, 73, 70, 70]) && has(8, [87, 69, 66, 80])) return 'image/webp';
 if (data.length >= 12 && has(4, [102, 116, 121, 112])) return 'video/mp4';
 if (has(0, [26, 69, 223, 163])) return 'video/webm';
}
