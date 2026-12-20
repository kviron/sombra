import {useWallpaperConfirmation} from './use-wallpaper-confirmation';
import {useRef, useState, type ReactNode} from 'react';
import {AppWindow, FolderOpen, ImagePlus, Trash2, Undo2} from 'lucide-react';
import {tauri} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {sceneMime} from '../model/scene-format';
import {workshopWebMime} from '../model/web-wallpaper';
import {accept, appScope} from '../model/selection';
import {importWallpaper, pruneWallpapers, setWallpaper, useSelection} from '../model/wallpaper';
import {useRotationConfig} from '../model/rotation-store';
import {confirmPersonalWallpaperOverride} from '../model/workshop-manual-override';
import {WallpaperRotationSettings} from './wallpaper-rotation-settings';
import {useWallpaperThumbnail} from '../model/wallpaper-thumbnail';
import {WallpaperSettingsCard} from './wallpaper-settings-card';
import {WallpaperCatalogPicker, type WallpaperCatalogState} from './wallpaper-catalog-picker';

export function WallpaperAction({
 label,
 disabled,
 onClick,
 children
}: {
 label: string;
 disabled: boolean;
 onClick: () => void;
 children: ReactNode;
}) {
 return (
  <Tooltip>
   <TooltipTrigger
    disabled={disabled}
    render={
     <Button type="button" size="icon-sm" variant="ghost" aria-label={label} disabled={disabled} onClick={onClick}>
      {children}
     </Button>
    }
   />
   <TooltipContent>{label}</TooltipContent>
  </Tooltip>
 );
}

type SharedGroupWallpaper = {
 configured: boolean;
 thumbnail?: string;
 busy: boolean;
 error?: string;
 actions?: (disabled: boolean) => ReactNode;
 onShare?: (file: File, signal: AbortSignal) => Promise<void>;
};

export function WallpaperSettings({
 scope,
 group = false,
 shared,
 onBusyChange,
 fallbackLabel,
 fallbackControl,
 showCatalog = false,
 beforeCatalog,
 catalogState,
 legacyAction,
 showRotation = false,
 signInScope
}: {
 scope?: string;
 group?: boolean;
 shared?: SharedGroupWallpaper;
 onBusyChange?: (busy: boolean) => void;
 fallbackLabel?: string;
 fallbackControl?: ReactNode;
 showCatalog?: boolean;
 beforeCatalog?: ReactNode;
 catalogState?: WallpaperCatalogState;
 legacyAction?: ReactNode;
 showRotation?: boolean;
 signInScope?: string;
}) {
 const ref = useRef<HTMLInputElement>(null);
 const locked = useRef(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [message, setMessage] = useState('');
 const current = useSelection(scope);
 const appWallpaper = useSelection(group ? appScope : undefined);
 const {confirm, confirmation} = useWallpaperConfirmation();
 const native = tauri.isTauri();
 const rotationProfile = showRotation && !group && scope === appScope && native ? signInScope : undefined;
 const {config: rotation} = useRotationConfig(rotationProfile);
 const confirmFile = () => (scope ? confirmPersonalWallpaperOverride(scope, signInScope, confirm) : undefined);
 const custom = current?.mode === 'custom';
 const usesShared = group && !current && shared?.configured;
 const asset = custom
  ? current.asset
  : group && !usesShared && appWallpaper?.mode === 'custom'
    ? appWallpaper.asset
    : undefined;
 const thumbnail = useWallpaperThumbnail(asset, !!rotationProfile);
 const video = asset?.mime.startsWith('video/');
 const chooseFileLabel = group
  ? custom
    ? 'Заменить личный фон группы'
    : 'Выбрать личный фон группы'
  : custom
    ? 'Заменить обои'
    : 'Выбрать файл';
 const pickFile = () => {
  if (!scope) return;
  if (native) void run(() => importWallpaper(scope, undefined, false, signInScope, confirmFile));
  else ref.current?.click();
 };
 const mediaLabel = video
  ? 'Видео'
  : asset?.mime === sceneMime
    ? 'Сцена'
    : asset?.mime === workshopWebMime
      ? 'Веб-обои'
      : 'Изображение';
 const selection = custom
  ? (thumbnail?.title ?? mediaLabel) + (group ? ' · Только для тебя' : '')
  : usesShared
    ? 'Общий фон · Изображение'
    : group
      ? 'Фон приложения'
      : (fallbackLabel ?? 'Стандартный фон');
 const actionBusy = busy || !!shared?.busy;
 const catalog = showCatalog && !!scope;

 async function run(action: () => Promise<void>) {
  if (locked.current || shared?.busy) return;
  locked.current = true;
  setBusy(true);
  setError('');
  setMessage('');
  onBusyChange?.(true);
  try {
   await action();
  } catch (cause) {
   setError(cause instanceof Error ? cause.message : String(cause));
  } finally {
   locked.current = false;
   setBusy(false);
   onBusyChange?.(false);
  }
 }

 return (
  <WallpaperSettingsCard
   title={group ? 'Текущий фон группы' : 'Текущий фон'}
   selection={rotation.enabled ? selection + ' · Очередь включена' : selection}
   thumbnail={usesShared ? shared?.thumbnail : thumbnail?.url}
   video={video}
   busy={actionBusy}
   error={error || shared?.error}
   message={message}
   details={
    fallbackControl || legacyAction || rotationProfile ? (
     <>
      {fallbackControl}
      {legacyAction}
      {rotationProfile && <WallpaperRotationSettings profile={rotationProfile} embedded />}
     </>
    ) : undefined
   }
   actions={
    <>
     {confirmation}
     {scope && !native && (
      <input
       ref={ref}
       type="file"
       accept={accept}
       hidden
       onChange={event => {
        const f = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (f) void run(() => importWallpaper(scope, f, false, signInScope, confirmFile));
       }}
      />
     )}
     {catalog && (
      <WallpaperCatalogPicker
       scope={scope}
       group={group}
       signInScope={signInScope}
       disabled={actionBusy}
       beforeCatalog={beforeCatalog}
       state={catalogState}
       onBusyChange={onBusyChange}
       onShare={shared?.onShare}
      />
     )}
     {scope &&
      (catalog ? (
       <WallpaperAction label={chooseFileLabel} disabled={actionBusy} onClick={pickFile}>
        <ImagePlus aria-hidden="true" />
       </WallpaperAction>
      ) : (
       <Button type="button" size="sm" isLoading={actionBusy} onClick={pickFile}>
        <ImagePlus aria-hidden="true" />
        {chooseFileLabel}
       </Button>
      ))}
     {scope && native && (
      <WallpaperAction
       label={group ? 'Импорт проекта для себя' : 'Импорт одного проекта'}
       disabled={actionBusy}
       onClick={() => void run(() => importWallpaper(scope, undefined, true, signInScope, confirmFile))}
      >
       <FolderOpen aria-hidden="true" />
      </WallpaperAction>
     )}
     {scope && group && current?.mode !== 'none' && (current || shared?.configured) && (
      <WallpaperAction
       label="Использовать фон приложения"
       disabled={actionBusy}
       onClick={() => void run(() => setWallpaper(scope, {mode: 'none'}))}
      >
       <AppWindow aria-hidden="true" />
      </WallpaperAction>
     )}
     {scope && current && (
      <WallpaperAction
       label={group ? 'Сбросить личный фон группы' : 'Сбросить обои'}
       disabled={actionBusy}
       onClick={() =>
        void run(async () => {
         if (custom && !(await confirm(group ? 'Сбросить личный фон группы?' : 'Сбросить выбранные обои?'))) return;
         await setWallpaper(scope, undefined, signInScope);
        })
       }
      >
       <Undo2 aria-hidden="true" />
      </WallpaperAction>
     )}
     {!group && (
      <WallpaperAction
       label="Очистить кэш"
       disabled={actionBusy}
       onClick={() =>
        void run(async () => {
         if (!(await confirm('Очистить кэш обоев? Будут удалены только неиспользуемые файлы старше суток.'))) return;
         const count = await pruneWallpapers();
         setMessage(
          count ? 'Неиспользуемых файлов удалено: ' + count + '.' : 'Неиспользуемых файлов старше суток нет.'
         );
        })
       }
      >
       <Trash2 aria-hidden="true" />
      </WallpaperAction>
     )}
     {shared?.actions?.(actionBusy)}
    </>
   }
  />
 );
}
