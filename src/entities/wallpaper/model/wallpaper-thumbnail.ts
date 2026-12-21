import {useEffect, useState} from 'react';
import {tauri} from '@/shared/api';
import type {Asset} from './selection';
import {sceneMime} from './scene-format';
import {workshopWebMime} from './web-wallpaper';
import {acquireWallpaperSource} from './wallpaper-media';
import {readWallpaperAsset} from './wallpaper';
import {getLocalCatalogRevision, localCatalogIsChanging} from './workshop-catalog-cache';

type Thumbnail = {url?: string; title?: string};
const previews = new Map<string, Promise<Thumbnail>>();
const previewLimit = 12;
const maxEdge = 160;

function snapshot(source: CanvasImageSource, width: number, height: number) {
 if (width < 1 || height < 1) return;
 const scale = Math.min(maxEdge / Math.max(width, height), 1);
 const canvas = document.createElement('canvas');
 canvas.width = Math.max(1, Math.round(width * scale));
 canvas.height = Math.max(1, Math.round(height * scale));
 const context = canvas.getContext('2d');
 if (!context) return;
 context.drawImage(source, 0, 0, canvas.width, canvas.height);
 return canvas.toDataURL('image/webp', 0.8);
}

async function makePreview(asset: Asset) {
 const lease = await acquireWallpaperSource(asset, () => readWallpaperAsset(asset));
 if (!lease) return;
 const {url} = lease;
 const video = asset.mime.startsWith('video/') ? document.createElement('video') : undefined;
 try {
  if (!video) {
   const image = new Image();
   image.src = url;
   await image.decode();
   return snapshot(image, image.naturalWidth, image.naturalHeight);
  }
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  await new Promise<void>((resolve, reject) => {
   const timer = setTimeout(() => finish(false), 3500);
   // Skip the opening fade when there is no playing layer to sample.
   const seek = () => {
    if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = Math.min(1, video.duration / 2);
   };
   const loaded = () => {
    if (!video.seeking && video.readyState >= 2) finish(true);
   };
   const failed = () => finish(false);
   function finish(ok: boolean) {
    clearTimeout(timer);
    video?.removeEventListener('loadedmetadata', seek);
    video?.removeEventListener('seeked', loaded);
    video?.removeEventListener('loadeddata', loaded);
    video?.removeEventListener('error', failed);
    if (ok) resolve();
    else reject(new Error('Wallpaper preview unavailable'));
   }
   video.addEventListener('loadedmetadata', seek);
   video.addEventListener('seeked', loaded);
   video.addEventListener('loadeddata', loaded);
   video.addEventListener('error', failed);
   video.src = url;
  });
  return snapshot(video, video.videoWidth, video.videoHeight);
 } finally {
  if (video) {
   video.removeAttribute('src');
   video.load();
  }
  lease.dispose();
 }
}

async function exactWallpaperEntry(rotationKey: string) {
 const revision = getLocalCatalogRevision();
 if (localCatalogIsChanging()) return;
 const catalog = await tauri.commands.wallpapers.readCatalog();
 return revision === getLocalCatalogRevision()
  ? catalog?.items.find(value => value.rotationKey === rotationKey)
  : undefined;
}

async function makeScenePoster(
 item: NonNullable<Awaited<ReturnType<typeof exactWallpaperEntry>>>,
 rotationKey: string
) {
 const revision = getLocalCatalogRevision();
 if (!item?.previewMime || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(item.previewMime)) return;
 const bytes = await tauri.commands.wallpapers.previewCatalog(item.id, false, false, rotationKey);
 if (revision !== getLocalCatalogRevision()) return;
 const url = URL.createObjectURL(new Blob([bytes], {type: item.previewMime}));
 try {
  const image = new Image();
  image.src = url;
  await image.decode();
  return snapshot(image, image.naturalWidth, image.naturalHeight);
 } finally {
  URL.revokeObjectURL(url);
 }
}

export function useWallpaperThumbnail(asset?: Asset, identifyInstalled = false) {
 const id = asset?.id;
 const source = asset?.source;
 const mime = asset?.mime;
 const stream = asset?.stream;
 const rotationKey = identifyInstalled && source === 'desktop' ? asset?.rotationKey : undefined;
 const key = id && source && mime ? [source, id, mime, !!stream, rotationKey].join(':') : undefined;
 const [result, setResult] = useState<{key: string; thumbnail: Thumbnail}>();
 useEffect(() => {
  if (!key || !id || !source || !mime || (mime === sceneMime && !rotationKey) || mime === workshopWebMime) return;
  let active = true;
  if (!rotationKey && mime.startsWith('video/')) {
   const playing = document.querySelector<HTMLVideoElement>(
    '[data-wallpaper-transition="presented"] video[data-wallpaper-video="' + CSS.escape(id) + '"]'
   );
   if (playing && playing.readyState >= 2 && playing.currentTime > 0) {
    try {
     const url = snapshot(playing, playing.videoWidth, playing.videoHeight);
     if (url) {
      setResult({key, thumbnail: {url}});
      return;
     }
    } catch {
     // A protected frame may be unreadable. Use the normal media source below.
    }
   }
  }
  let pending = previews.get(key);
  if (!pending) {
   pending = (async (): Promise<Thumbnail> => {
    const item = rotationKey ? await exactWallpaperEntry(rotationKey).catch(() => undefined) : undefined;
    const image =
     mime === sceneMime
      ? item?.importKind === 'scene' && rotationKey
        ? makeScenePoster(item, rotationKey)
        : undefined
      : makePreview({id, source, mime, stream});
    const url = await image?.catch(() => undefined);
    return {url, title: item?.title};
   })();
   if (previews.size >= previewLimit) {
    const oldest = previews.keys().next().value;
    if (oldest) previews.delete(oldest);
   }
   previews.set(key, pending);
  }
  void pending.then(thumbnail => {
   if (!thumbnail.url && previews.get(key) === pending) previews.delete(key);
   if (active) setResult({key, thumbnail});
  });
  return () => {
   active = false;
  };
 }, [id, source, mime, key, stream, rotationKey]);
 return result?.key === key ? result?.thumbnail : undefined;
}
