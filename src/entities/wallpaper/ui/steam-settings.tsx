import {useId} from 'react';
import {Button} from '@/shared/ui/button';
import {SettingsField} from '@/shared/ui/settings-field';
import {useWorkshopDownloaderStatus} from '../model/workshop-download';
import type {SteamWallpaperIdentity} from '../model/use-steam-wallpaper-identity';

function SteamIdentityAction({identity}: {identity: SteamWallpaperIdentity}) {
 if (identity.steamId) {
  return (
   <Button type="button" size="sm" variant="outline" onClick={identity.reset}>
    Сбросить подтверждение
   </Button>
  );
 }
 if (identity.pending) {
  return (
   <Button type="button" size="sm" variant="ghost" onClick={identity.cancel}>
    Отменить вход
   </Button>
  );
 }
 return (
  <Button type="button" size="sm" variant="outline" onClick={() => void identity.connect()}>
   Войти через Steam
  </Button>
 );
}

export function SteamWallpaperSettings({identity}: {identity: SteamWallpaperIdentity}) {
 const heading = useId();
 const downloader = useWorkshopDownloaderStatus();
 if (!identity.available || (downloader !== 'unsupported' && !identity.steamId)) return null;
 return (
  <section aria-labelledby={heading} className="glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3">
   <h3 id={heading} className="text-sm font-semibold">
    Авторизация в Steam
   </h3>
   <SettingsField
    label={identity.steamId ? 'Аккаунт подтверждён' : 'Подтверждение аккаунта'}
    description={
     identity.steamId
      ? `SteamID: ${identity.steamId}.`
      : 'Откроется страница Steam в браузере. Если Steam покажет QR-код, его можно отсканировать там.'
    }
    control={<SteamIdentityAction identity={identity} />}
    footer={
     identity.error ? (
      <p role="alert" className="text-destructive text-xs">
       {identity.error}
      </p>
     ) : identity.pending ? (
      <p role="status" className="text-muted-foreground text-xs">
       Подтвердите аккаунт на странице Steam.
      </p>
     ) : undefined
    }
   />
  </section>
 );
}

export function WorkshopSteamIdentityBanner({identity}: {identity: SteamWallpaperIdentity}) {
 const downloader = useWorkshopDownloaderStatus();
 if (!identity.available || identity.steamId || downloader !== 'unsupported') return null;
 return (
  <aside
   aria-label="Подтверждение аккаунта Steam"
   className="bg-glass-content border-glass-line flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
  >
   <div className="min-w-0 flex-1">
    <p className="text-sm font-medium">Подтвердить аккаунт Steam</p>
    {identity.error ? (
     <p role="alert" className="text-destructive text-xs">
      {identity.error}
     </p>
    ) : (
     <p role={identity.pending ? 'status' : undefined} className="text-muted-foreground text-xs">
      {identity.pending ? 'Завершите вход в браузере.' : 'Каталог работает и без входа.'}
     </p>
    )}
   </div>
   <SteamIdentityAction identity={identity} />
  </aside>
 );
}
