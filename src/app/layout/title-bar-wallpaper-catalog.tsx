import {
 appScope,
 useSteamWallpaperIdentity,
 WallpaperCatalogPicker,
 WorkshopSteamIdentityBanner
} from '@/entities/wallpaper';

function CatalogSteamBanner({signInScope}: {signInScope?: string}) {
 const identity = useSteamWallpaperIdentity(signInScope);
 return <WorkshopSteamIdentityBanner identity={identity} />;
}

/** Only the regular application wallpaper is edited here, even inside a group. */
export function TitleBarWallpaperCatalog({signInScope}: {signInScope?: string}) {
 return (
  <WallpaperCatalogPicker
   scope={appScope}
   signInScope={signInScope}
   group={false}
   disabled={false}
   iconOnly
   beforeCatalog={<CatalogSteamBanner signInScope={signInScope} />}
  />
 );
}
