import {useId, useRef, useState, type ReactNode} from 'react';
import {FolderOpen, ImagePlus, Image as WallpaperIcon, Trash2} from 'lucide-react';
import {tauri} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {accept} from '../model/selection';
import {importWallpaper, pruneWallpapers, setWallpaper, useSelection} from '../model/wallpaper';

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
 catalogAction?: ReactNode;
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
 const custom = current?.mode === 'custom';
 const selection = custom
  ? current.asset.mime.startsWith('video/')
    ? 'Видео с устройства'
    : 'Картинка с устройства'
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
  <section aria-labelledby={heading} className="bg-glass-content border-glass-line grid gap-3 rounded-xl border p-3.5">
   <header className="flex items-start gap-3">
    <span
     className="bg-muted/40 border-glass-line text-foreground grid size-9 shrink-0 place-items-center rounded-lg border"
     aria-hidden="true"
    >
     <WallpaperIcon className="size-4" />
    </span>
    <div className="min-w-0">
     <h3 id={heading} className="text-sm font-semibold">
      {group ? 'Личный фон группы' : 'Обои на этом устройстве'}
     </h3>
     <p className="text-muted-foreground mt-0.5 text-xs">
      Выбрано: {selection}. {group ? 'Видно только тебе.' : 'Файлы хранятся локально.'}
     </p>
    </div>
   </header>
   <div className="flex flex-wrap items-center gap-2">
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
    <Button
     type="button"
     size="sm"
     disabled={busy}
     onClick={() =>
      native ? void run(() => importWallpaper(scope, undefined, false, signInScope)) : ref.current?.click()
     }
    >
     <ImagePlus />
     {custom ? 'Заменить обои' : 'Выбрать файл'}
    </Button>
    {catalogAction}
    {native && (
     <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => void run(() => importWallpaper(scope, undefined, true, signInScope))}
     >
      <FolderOpen />
      Импорт одного проекта
     </Button>
    )}
   </div>
   <p className="text-muted-foreground text-xs">PNG, JPEG, WebP, MP4 или WebM до 32 МиБ.</p>
   {fallbackControl && <div className="border-glass-line border-t pt-2">{fallbackControl}</div>}
   <div className="border-glass-line flex flex-wrap items-center gap-2 border-t pt-2">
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
     <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => {
       if (custom && !window.confirm(group ? 'Вернуть общий фон группы?' : 'Сбросить выбранные обои?')) return;
       void run(() => setWallpaper(scope, undefined, signInScope));
      }}
     >
      <Trash2 />
      {group ? 'Как в группе' : 'Сбросить обои'}
     </Button>
    )}
    {legacyAction}
    {!group && (
     <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => {
       if (!window.confirm('Очистить кэш обоев? Будут удалены только неиспользуемые файлы старше суток.')) return;
       void run(async () => {
        const count = await pruneWallpapers();
        setMessage(count ? 'Неиспользуемых файлов удалено: ' + count + '.' : 'Неиспользуемых файлов старше суток нет.');
       });
      }}
     >
      Очистить кэш
     </Button>
    )}
   </div>
   {error ? (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   ) : message ? (
    <p role="status" className="text-muted-foreground text-xs">
     {message}
    </p>
   ) : custom ? (
    <p className="text-muted-foreground text-xs">Обои сохранены в локальном кэше.</p>
   ) : undefined}
  </section>
 );
}
