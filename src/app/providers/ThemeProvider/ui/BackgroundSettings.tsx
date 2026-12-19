import {useId, useState} from 'react';
import {Images, X} from 'lucide-react';
import {Dialog} from 'radix-ui';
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
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {PresetBackgroundSettings} from './PresetBackgroundSettings';
import {BackgroundImageSettings} from './BackgroundImageSettings';
import {WallpaperPlaybackSettings} from './WallpaperPlaybackSettings';
import {useTheme} from '../lib/useTheme';
import {useLegacyBackground} from '../lib/legacy-background-context';

export function BackgroundSettings({steamScope, signInScope}: {steamScope?: string; signInScope?: string}) {
 const heading = useId();
 const [catalogOpen, setCatalogOpen] = useState(false);
 const {background} = useTheme();
 const {backgroundImage} = useLegacyBackground();
 const fallback = backgroundImage
  ? 'Ранее сохранённая картинка'
  : background === 'light-beams'
    ? 'Световые лучи'
    : 'Встроенный фон Sombra';

 return (
  <Dialog.Root open={catalogOpen} onOpenChange={setCatalogOpen}>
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
     catalogAction={busy => (
      <Dialog.Trigger asChild>
       <Button type="button" size="sm" disabled={busy}>
        <Images aria-hidden="true" />
        Выбрать фон
       </Button>
      </Dialog.Trigger>
     )}
     legacyAction={backgroundImage ? <BackgroundImageSettings /> : undefined}
    />
    {signInScope && <SignInWallpaperSetting key={signInScope} scope={signInScope} />}
    <WallpaperPlaybackSettings />
   </section>
   <Dialog.Portal>
    <DialogBackdrop className="z-[150]" />
    <DialogSurface className="border-glass-line text-foreground fixed top-1/2 left-1/2 z-[151] grid max-h-[90dvh] w-[min(94vw,920px)] -translate-1/2 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl border">
     <header className="border-glass-line flex items-center justify-between gap-2 border-b p-3">
      <Dialog.Title className="text-sm font-semibold">Каталог обоев</Dialog.Title>
      <Dialog.Description className="sr-only">
       Выберите установленные обои или найдите новые в Steam Workshop
      </Dialog.Description>
      <Dialog.Close asChild>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Закрыть каталог">
        <X aria-hidden="true" />
       </Button>
      </Dialog.Close>
     </header>
     <div className="grid min-h-0 min-w-0 content-start gap-3 overflow-y-auto p-3">
      <WorkshopCatalog
       scope={appScope}
       signInScope={signInScope}
       embedded
       initiallyOpen
       onApplied={() => setCatalogOpen(false)}
      />
      <SteamWallpaperSettings key={steamScope} scope={steamScope} />
     </div>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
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
