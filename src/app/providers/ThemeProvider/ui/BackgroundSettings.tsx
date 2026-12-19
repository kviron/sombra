import {useId} from 'react';
import {
 appScope,
 SteamWallpaperSettings,
 WallpaperLibrary,
 WallpaperSettings,
 WorkshopCatalog
} from '@/entities/wallpaper';
import {PresetBackgroundSettings} from './PresetBackgroundSettings';
import {BackgroundImageSettings} from './BackgroundImageSettings';
import {WallpaperPlaybackSettings} from './WallpaperPlaybackSettings';
import {useTheme} from '../lib/useTheme';
import {useLegacyBackground} from '../lib/legacy-background-context';

export function BackgroundSettings({steamScope}: {steamScope?: string}) {
 const heading = useId();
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
   <WallpaperLibrary scope={appScope} />
   <WallpaperSettings
    scope={appScope}
    fallbackLabel={fallback}
    fallbackControl={<PresetBackgroundSettings />}
    legacyAction={backgroundImage ? <BackgroundImageSettings /> : undefined}
   />
   <WallpaperPlaybackSettings />
   <WorkshopCatalog scope={appScope} />
   <SteamWallpaperSettings key={steamScope} scope={steamScope} />
  </section>
 );
}
