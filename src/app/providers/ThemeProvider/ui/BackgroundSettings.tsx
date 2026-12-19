import {useId, useState} from 'react';
import {
 appScope,
 SteamWallpaperSettings,
 useSignInWallpaperSettings,
 WallpaperLibrary,
 WallpaperSettings,
 WorkshopCatalog
} from '@/entities/wallpaper';
import {Label} from '@/shared/ui/label';
import {SettingsField} from '@/shared/ui/settings-field';
import {Switch} from '@/shared/ui/switch';
import {PresetBackgroundSettings} from './PresetBackgroundSettings';
import {BackgroundImageSettings} from './BackgroundImageSettings';
import {WallpaperPlaybackSettings} from './WallpaperPlaybackSettings';
import {useTheme} from '../lib/useTheme';
import {useLegacyBackground} from '../lib/legacy-background-context';

export function BackgroundSettings({steamScope, signInScope}: {steamScope?: string; signInScope?: string}) {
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
   <WallpaperLibrary scope={appScope} signInScope={signInScope} />
   <WallpaperSettings
    scope={appScope}
    signInScope={signInScope}
    fallbackLabel={fallback}
    fallbackControl={<PresetBackgroundSettings />}
    legacyAction={backgroundImage ? <BackgroundImageSettings /> : undefined}
   />
   {signInScope && <SignInWallpaperSetting key={signInScope} scope={signInScope} />}
   <WallpaperPlaybackSettings />
   <WorkshopCatalog scope={appScope} signInScope={signInScope} />
   <SteamWallpaperSettings key={steamScope} scope={steamScope} />
  </section>
 );
}

function SignInWallpaperSetting({scope}: {scope: string}) {
 const id = useId();
 const {enabled, canEnable, setEnabled} = useSignInWallpaperSettings(scope);
 const [error, setError] = useState(false);
 return (
  <SettingsField
   label={<Label htmlFor={id}>Показывать обои на экране входа</Label>}
   description={
    canEnable
     ? 'После выбора этого профиля Sombra покажет сохранённые на устройстве обои. На экране выбора аккаунта останется встроенный фон.'
     : 'Сначала примени локальные обои в этом профиле.'
   }
   control={
    <Switch
     id={id}
     checked={enabled}
     disabled={!canEnable}
     onCheckedChange={value => {
      try {
       setEnabled(value);
       setError(false);
      } catch {
       setError(true);
      }
     }}
    />
   }
   footer={
    error && (
     <p role="alert" className="text-destructive text-xs">
      Не удалось сохранить настройку экрана входа.
     </p>
    )
   }
  />
 );
}
