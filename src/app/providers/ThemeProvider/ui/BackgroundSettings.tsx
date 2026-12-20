import {useId, useState} from 'react';
import {SettingsField} from '@/shared/ui/settings-field';
import {Switch} from '@/shared/ui/switch';
import {setWallpaperAccentEnabled, useWallpaperAccentEnabled} from '../lib/wallpaper-accent';
import {
 appScope,
 SteamWallpaperSettings,
 useSteamWallpaperIdentity,
 WallpaperLibrary,
 WallpaperSettings,
 WorkshopSteamIdentityBanner
} from '@/entities/wallpaper';
import {PresetBackgroundSettings} from './PresetBackgroundSettings';
import {BackgroundImageSettings} from './BackgroundImageSettings';
import {WallpaperPlaybackSettings} from './WallpaperPlaybackSettings';
import {useTheme} from '../lib/useTheme';
import {useLegacyBackground} from '../lib/legacy-background-context';

export function BackgroundSettings({signInScope}: {signInScope?: string}) {
 const heading = useId();
 const accentId = useId();
 const accentEnabled = useWallpaperAccentEnabled(signInScope);
 const [accentError, setAccentError] = useState(false);
 const steamIdentity = useSteamWallpaperIdentity(signInScope);
 const {background} = useTheme();
 const {backgroundImage} = useLegacyBackground();
 const fallback = backgroundImage
  ? 'Ранее сохранённая картинка'
  : background === 'light-beams'
    ? 'Световые лучи'
    : 'Встроенный фон Sombra';

 return (
  <section aria-labelledby={heading} className="grid min-w-0 gap-3">
   <header>
    <h2 data-settings-plain-heading id={heading} className="text-base font-semibold">
     Обои
    </h2>
    <p className="text-muted-foreground mt-0.5 text-xs">
     По умолчанию для приложения. Личные фоны групп настраиваются отдельно.
    </p>
   </header>
   <WallpaperLibrary scope={appScope} signInScope={signInScope} />
   <WallpaperSettings
    scope={appScope}
    signInScope={signInScope}
    fallbackLabel={fallback}
    fallbackControl={<PresetBackgroundSettings />}
    showCatalog
    showRotation
    beforeCatalog={<WorkshopSteamIdentityBanner identity={steamIdentity} />}
    legacyAction={backgroundImage ? <BackgroundImageSettings /> : undefined}
   />
   {signInScope && (
    <section className="glass-panel border-glass-line rounded-xl border p-3">
     <SettingsField
      label="Акцент из обоев"
      htmlFor={accentId}
      control={
       <Switch
        id={accentId}
        checked={accentEnabled}
        onCheckedChange={enabled => {
         try {
          setWallpaperAccentEnabled(signInScope, enabled);
          setAccentError(false);
         } catch {
          setAccentError(true);
         }
        }}
       />
      }
     />
     {accentError && (
      <p role="status" className="text-muted-foreground text-xs">
       Не удалось сохранить настройку.
      </p>
     )}
    </section>
   )}
   <WallpaperPlaybackSettings />
   <SteamWallpaperSettings identity={steamIdentity} />
  </section>
 );
}
