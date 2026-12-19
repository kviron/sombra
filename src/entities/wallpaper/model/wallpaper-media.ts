import {tauri} from '@/shared/api';
import type {Asset} from './selection';

export type MediaLease = {url: string; dispose: () => void};

export function blobWallpaperSource(blob?: Blob): MediaLease | undefined {
 if (!blob?.size) return;
 const url = URL.createObjectURL(blob);
 return {url, dispose: () => URL.revokeObjectURL(url)};
}

function leaseFromTicket(ticket: {url: string; token: string}): MediaLease {
 let released = false;
 return {
  url: ticket.url,
  dispose: () => {
   if (released) return;
   released = true;
   void tauri.commands.wallpapers.releaseVideo(ticket.token).catch(() => {});
  }
 };
}

export async function acquireWallpaperSource(asset: Asset, read: () => Promise<Blob | undefined>) {
 if (asset.source === 'desktop' && asset.stream && asset.mime.startsWith('video/'))
  return leaseFromTicket(await tauri.commands.wallpapers.videoUrl(asset.id));
 return blobWallpaperSource(await read());
}

export async function openManagedCatalogVideo(id: string) {
 return leaseFromTicket(await tauri.commands.wallpapers.catalogVideoUrl(id));
}
