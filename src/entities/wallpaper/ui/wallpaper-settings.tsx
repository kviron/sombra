import {useId, useRef, useState, type ReactNode} from 'react';
import {Film, FolderOpen, ImagePlus, Image as WallpaperIcon, LoaderCircle, Trash2, Undo2} from 'lucide-react';
import {tauri} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {accept} from '../model/selection';
import {importWallpaper, pruneWallpapers, setWallpaper, useSelection} from '../model/wallpaper';
import {useWallpaperThumbnail} from '../model/wallpaper-thumbnail';

function WallpaperAction({
 label,
 compact,
 disabled,
 onClick,
 children
}: {
 label: string;
 compact: boolean;
 disabled: boolean;
 onClick: () => void;
 children: ReactNode;
}) {
 const button = (
  <Button
   type="button"
   size={compact ? 'icon-sm' : 'sm'}
   variant="ghost"
   aria-label={compact ? label : undefined}
   disabled={disabled}
   onClick={onClick}
  >
   {children}
   {!compact && label}
  </Button>
 );
 return compact ? (
  <Tooltip>
   <TooltipTrigger disabled={disabled} render={button} />
   <TooltipContent>{label}</TooltipContent>
  </Tooltip>
 ) : (
  button
 );
}

export function WallpaperSettings({
 scope,
 group = false,
 onBusyChange,
 fallbackLabel,
 fallbackControl,
 catalogAction,
 legacyAction,
 signInScope
}: {
 scope: string;
 group?: boolean;
 onBusyChange?: (busy: boolean) => void;
 fallbackLabel?: string;
 fallbackControl?: ReactNode;
 catalogAction?: (busy: boolean) => ReactNode;
 legacyAction?: ReactNode;
 signInScope?: string;
}) {
 const heading = useId();
 const ref = useRef<HTMLInputElement>(null);
 const locked = useRef(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [message, setMessage] = useState('');
 const current = useSelection(scope);
 const native = tauri.isTauri();
 const thumbnail = useWallpaperThumbnail(!group && current?.mode === 'custom' ? current.asset : undefined);
 const custom = current?.mode === 'custom';
 const video = current?.mode === 'custom' && current.asset.mime.startsWith('video/');
 const chooseFileLabel = custom ? 'Заменить обои' : 'Выбрать файл';
 const pickFile = () =>
  native ? void run(() => importWallpaper(scope, undefined, false, signInScope)) : ref.current?.click();
 const selection = custom
  ? video
    ? 'Видео'
    : 'Изображение'
  : group
    ? current?.mode === 'none'
      ? 'Фон приложения'
      : 'Общий фон группы'
    : (fallbackLabel ?? 'Стандартный фон');

 async function run(action: () => Promise<void>) {
  if (locked.current) return;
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
  <section aria-labelledby={heading} className="glass-panel border-glass-line grid min-w-0 gap-2 rounded-xl border p-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <header className="flex min-w-0 items-center gap-2.5">
     <span
      className="bg-muted/40 border-glass-line text-foreground grid h-8 w-12 shrink-0 place-items-center overflow-hidden rounded-md border"
      aria-hidden="true"
     >
      {busy && catalogAction ? (
       <LoaderCircle className="size-4 motion-safe:animate-spin" />
      ) : thumbnail ? (
       <img alt="" src={thumbnail} className="size-full object-cover" />
      ) : video ? (
       <Film className="size-4" />
      ) : (
       <WallpaperIcon className="size-4" />
      )}
     </span>
     <div className="min-w-0">
      <h3 id={heading} className="text-sm font-semibold">
       {group ? 'Личный фон группы' : 'Обои на этом устройстве'}
      </h3>
      <p className="text-muted-foreground text-xs">
       {selection}
       {group ? ' · Видно только тебе' : ''}
      </p>
     </div>
    </header>
    <div className="flex flex-wrap items-center gap-1">
     {!native && (
      <input
       ref={ref}
       type="file"
       accept={accept}
       hidden
       onChange={event => {
        const f = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (f) void run(() => importWallpaper(scope, f, false, signInScope));
       }}
      />
     )}
     {catalogAction?.(busy)}
     {catalogAction ? (
      <WallpaperAction label={chooseFileLabel} compact disabled={busy} onClick={pickFile}>
       <ImagePlus aria-hidden="true" />
      </WallpaperAction>
     ) : (
      <Button type="button" size="sm" isLoading={busy} onClick={pickFile}>
       <ImagePlus aria-hidden="true" />
       {chooseFileLabel}
      </Button>
     )}
     {native && (
      <WallpaperAction
       label="Импорт одного проекта"
       compact={!group}
       disabled={busy}
       onClick={() => void run(() => importWallpaper(scope, undefined, true, signInScope))}
      >
       <FolderOpen aria-hidden="true" />
      </WallpaperAction>
     )}
     {group && current?.mode !== 'none' && (
      <Button
       type="button"
       size="sm"
       variant="ghost"
       disabled={busy}
       onClick={() => void run(() => setWallpaper(scope, {mode: 'none'}))}
      >
       Фон приложения
      </Button>
     )}
     {current && (
      <WallpaperAction
       label={group ? 'Как в группе' : 'Сбросить обои'}
       compact={!group}
       disabled={busy}
       onClick={() => {
        if (custom && !window.confirm(group ? 'Вернуть общий фон группы?' : 'Сбросить выбранные обои?')) return;
        void run(() => setWallpaper(scope, undefined, signInScope));
       }}
      >
       <Undo2 aria-hidden="true" />
      </WallpaperAction>
     )}
     {!group && (
      <WallpaperAction
       label="Очистить кэш"
       compact
       disabled={busy}
       onClick={() => {
        if (!window.confirm('Очистить кэш обоев? Будут удалены только неиспользуемые файлы старше суток.')) return;
        void run(async () => {
         const count = await pruneWallpapers();
         setMessage(
          count ? 'Неиспользуемых файлов удалено: ' + count + '.' : 'Неиспользуемых файлов старше суток нет.'
         );
        });
       }}
      >
       <Trash2 aria-hidden="true" />
      </WallpaperAction>
     )}
    </div>
   </div>
   {(fallbackControl || legacyAction) && (
    <div className="border-glass-line grid min-w-0 gap-1 border-t pt-2">
     {fallbackControl}
     {legacyAction}
    </div>
   )}
   {busy && (
    <span role="status" className="sr-only">
     Обработка обоев…
    </span>
   )}
   {error ? (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   ) : message ? (
    <p role="status" className="text-muted-foreground text-xs">
     {message}
    </p>
   ) : undefined}
  </section>
 );
}
