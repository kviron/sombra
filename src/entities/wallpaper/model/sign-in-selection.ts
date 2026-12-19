import {parseSelection} from './selection.ts';

type SignInWallpaperOwner = {scope: string; assetId: string};

export function signInWallpaperOwner(raw: string | null): SignInWallpaperOwner | undefined {
 if (!raw) return;
 try {
  const value = JSON.parse(raw);
  if (typeof value?.scope === 'string' && typeof value.assetId === 'string' && /^[a-f0-9]{32}$/.test(value.assetId))
   return {scope: value.scope, assetId: value.assetId};
 } catch {
  // Unrecognized data never grants pre-auth access.
 }
}

export function desktopAppWallpaperId(raw: string | null) {
 const selection = parseSelection(raw);
 return selection?.mode === 'custom' && selection.asset.source === 'desktop' ? selection.asset.id : undefined;
}

export function allowedSignInWallpaper({
 scope,
 wallpaper,
 owner,
 hidden
}: {
 scope?: string;
 wallpaper: string | null;
 owner: string | null;
 hidden: boolean;
}) {
 if (!scope || hidden) return null;
 const claim = signInWallpaperOwner(owner);
 if (!claim || claim.scope !== scope || claim.assetId !== desktopAppWallpaperId(wallpaper)) return null;
 return wallpaper;
}
