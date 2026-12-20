import {tauri} from '@/shared/api';
import type {Asset} from './selection';
import {sceneAssetUrl, sceneMime} from './scene-format';

export type MediaLease = {url: string; dispose: () => void; retain: () => (() => void) | undefined};

export function retainableWallpaperSource(url: string, close: () => void): MediaLease {
 let owners = 1;
 function releaseOwner() {
  let released = false;
  return () => {
   if (released) return;
   released = true;
   if (--owners === 0) close();
  };
 }
 return {
  url,
  dispose: releaseOwner(),
  retain: () => {
   if (owners === 0) return;
   owners += 1;
   return releaseOwner();
  }
 };
}

export function blobWallpaperSource(blob?: Blob): MediaLease | undefined {
 if (!blob?.size) return;
 const url = URL.createObjectURL(blob);
 return retainableWallpaperSource(url, () => URL.revokeObjectURL(url));
}

function leaseFromTicket(ticket: {url: string; token: string}): MediaLease {
 return retainableWallpaperSource(
  ticket.url,
  () => void tauri.commands.wallpapers.releaseVideo(ticket.token).catch(() => {})
 );
}

export async function acquireWallpaperSource(asset: Asset, read: () => Promise<Blob | undefined>) {
 if (asset.source === 'desktop' && asset.mime === sceneMime)
  return retainableWallpaperSource(sceneAssetUrl(asset.id), () => {});
 if (asset.source === 'desktop' && asset.stream && asset.mime.startsWith('video/'))
  return leaseFromTicket(await tauri.commands.wallpapers.videoUrl(asset.id));
 return blobWallpaperSource(await read());
}

export async function openManagedCatalogVideo(id: string) {
 return leaseFromTicket(await tauri.commands.wallpapers.catalogVideoUrl(id));
}
