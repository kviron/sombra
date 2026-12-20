import {displayWallpaperFolder} from '../model/wallpaper-folder-display';
import {useWallpaperConfirmation} from './use-wallpaper-confirmation';
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {Dialog} from 'radix-ui';
import {ArrowUpRight, FolderOpen, RefreshCw, Undo2, X} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem, WallpaperCatalog} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {confirmPersonalWallpaperOverride} from '../model/workshop-manual-override';
import {beginWallpaperSelection, commitImportedWallpaper, finishWallpaperSelection} from '../model/wallpaper';

const pageSize = 12;

function LibraryPreview({item}: {item: CatalogItem}) {
 const [open, setOpen] = useState(false);
 const [src, setSrc] = useState('');
 const [error, setError] = useState(false);
 useEffect(() => {
  if (!open) return;
  let active = true;
  let url = '';
  void tauri.commands.wallpapers
   .previewCatalog(item.id, true)
   .then(bytes => {
    if (!active) return;
    url = URL.createObjectURL(new Blob([bytes], {type: item.previewMime ?? undefined}));
    setSrc(url);
   })
   .catch(() => {
    if (active) setError(true);
   });
  return () => {
   active = false;
   if (url) URL.revokeObjectURL(url);
  };
 }, [open, item.id, item.previewMime]);
 return (
  <Dialog.Root
   open={open}
   onOpenChange={value => {
    setOpen(value);
    if (!value) {
     setSrc('');
     setError(false);
    }
   }}
  >
   <Dialog.Trigger asChild>
    <Button type="button" size="sm" variant="ghost" aria-label={'Посмотреть обои: ' + item.title}>
     Превью
    </Button>
   </Dialog.Trigger>
   <Dialog.Portal>
    <DialogBackdrop className="z-[160]" />
    <DialogSurface className="border-glass-line text-foreground fixed top-1/2 left-1/2 z-[161] grid w-[min(94vw,840px)] -translate-1/2 gap-3 rounded-xl border p-3">
     <header className="flex items-center justify-between gap-2">
      <Dialog.Title className="min-w-0 text-sm font-semibold break-words">{item.title}</Dialog.Title>
      <Dialog.Close asChild>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Закрыть превью">
        <X />
       </Button>
      </Dialog.Close>
     </header>
     <Dialog.Description className="sr-only">Предпросмотр локальных обоев</Dialog.Description>
     {error ? (
      <p role="alert">Не удалось открыть этот файл. Проверьте формат и кодек.</p>
     ) : src ? (
      item.importKind === 'video' ? (
       <video
        src={src}
        muted
        controls
        playsInline
        onError={() => setError(true)}
        className="max-h-[72dvh] w-full rounded-md"
       />
      ) : (
       <img
        alt={item.title}
        src={src}
        onError={() => setError(true)}
        className="max-h-[72dvh] w-full rounded-md object-contain"
       />
      )
     ) : (
      <p role="status">Загружаю превью…</p>
     )}
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}

export function WallpaperLibrary({scope, signInScope}: {scope: string; signInScope?: string}) {
 const {confirm, confirmation} = useWallpaperConfirmation();
 const native = tauri.isTauri();
 const [catalog, setCatalog] = useState<WallpaperCatalog | null>(null);
 const [query, setQuery] = useState('');
 const [page, setPage] = useState(0);
 const [message, setMessage] = useState('');
 const [error, setError] = useState('');
 const [busy, setBusy] = useState(false);
 const lock = useRef(false);
 const run = useCallback(async (action: () => Promise<void>) => {
  if (lock.current) return;
  lock.current = true;
  setBusy(true);
  setError('');
  setMessage('');
  try {
   await action();
  } catch (cause) {
   setError(cause instanceof Error ? cause.message : String(cause));
  } finally {
   lock.current = false;
   setBusy(false);
  }
 }, []);
 const refresh = useCallback(async () => {
  setCatalog(await tauri.commands.wallpapers.readCatalog(true));
  setPage(0);
 }, []);
 useEffect(() => {
  if (native) void run(refresh);
 }, [native, refresh, run]);
 const results =
  catalog?.items.filter(item => item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) ?? [];
 if (!native)
  return (
   <p className="text-muted-foreground text-xs">
    Папка с обоями доступна в настольной Sombra. Здесь можно выбрать отдельный файл.
   </p>
  );
 const button = (text: string, action: () => Promise<void>) => (
  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(action)}>
   {text}
  </Button>
 );
 const folderAction = (
  label: string,
  icon: ReactNode,
  action: () => Promise<void>,
  {
   disabled = false,
   tooltip = label,
   variant = 'outline'
  }: {
   disabled?: boolean;
   tooltip?: string;
   variant?: 'outline' | 'ghost';
  } = {}
 ) => (
  <Tooltip>
   <TooltipTrigger
    disabled={busy || disabled}
    render={
     <Button
      type="button"
      variant={variant}
      size="icon"
      aria-label={label}
      disabled={busy || disabled}
      onClick={() => void run(action)}
     >
      {icon}
     </Button>
    }
   />
   <TooltipContent side={variant === 'ghost' ? 'top' : 'bottom'}>{tooltip}</TooltipContent>
  </Tooltip>
 );
 const applyItem = (item: CatalogItem) => async () => {
  const stopQueue = await confirmPersonalWallpaperOverride(scope, signInScope, confirm);
  if (!stopQueue) return;
  const intent = beginWallpaperSelection(scope);
  try {
   const asset = await tauri.commands.wallpapers.importCatalog(item.id, true);
   if (await commitImportedWallpaper(scope, intent, asset, signInScope, stopQueue)) {
    setMessage('Установлены обои: ' + item.title + '.');
   }
  } finally {
   finishWallpaperSelection(scope, intent);
  }
 };

 const displayFolder = displayWallpaperFolder(catalog?.folder ?? '');
 return (
  <section aria-label="Мои обои" className="glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3">
   {confirmation}
   <header className="flex items-center justify-between gap-2">
    <h3 className="text-sm font-semibold">Мои обои</h3>
    {folderAction(
     'Вернуть стандартную папку',
     <Undo2 aria-hidden="true" />,
     async () => {
      await tauri.commands.wallpapers.forgetCatalog(true);
      await refresh();
     },
     {tooltip: 'Сбросить настройку', variant: 'ghost'}
    )}
   </header>
   <div className="flex min-w-0 items-center gap-1.5">
    <Input
     readOnly
     aria-label="Путь к папке с обоями"
     value={displayFolder}
     title={displayFolder || undefined}
     className="min-w-0 flex-1 truncate text-sm"
    />
    {folderAction('Выбрать папку с обоями', <FolderOpen aria-hidden="true" />, async () => {
     const next = await tauri.commands.wallpapers.pickCatalog(true);
     if (next) {
      setCatalog(next);
      setPage(0);
     }
    })}
    {folderAction(
     'Открыть папку',
     <ArrowUpRight aria-hidden="true" />,
     async () => {
      await tauri.commands.wallpapers.openLibrary();
     },
     {disabled: !catalog}
    )}
    {folderAction('Обновить список обоев', <RefreshCw aria-hidden="true" />, refresh)}
   </div>
   <p className="text-muted-foreground text-xs">Смена папки не переносит файлы и не сбрасывает обои.</p>
   {busy && (
    <p role="status" className="sr-only">
     Обновляю библиотеку…
    </p>
   )}
   {error && (
    <p role="alert" className="text-destructive text-xs">
     {error}
    </p>
   )}
   {message && (
    <p role="status" className="text-muted-foreground text-xs">
     {message}
    </p>
   )}
   {!!catalog?.items.length && (
    <Input
     type="search"
     aria-label="Поиск в моих обоях"
     placeholder="Поиск в моих обоях"
     value={query}
     maxLength={100}
     onChange={event => {
      setQuery(event.currentTarget.value);
      setPage(0);
     }}
    />
   )}
   {catalog?.limited && <p className="text-muted-foreground text-xs">Показана только часть файлов.</p>}
   {!!catalog?.items.length && !results.length && <p className="text-muted-foreground text-xs">Нет совпадений.</p>}
   {!!results.length && (
    <ul className="divide-border/60 divide-y">
     {results.slice(page * pageSize, (page + 1) * pageSize).map(item => (
      <li
       key={catalog?.folder + ':' + item.id}
       className="flex flex-wrap items-center justify-between gap-2 py-2"
       onDoubleClick={event => {
        if (!busy && !(event.target as Element).closest('button, a, input')) void run(applyItem(item));
       }}
      >
       <div className="min-w-0 flex-1">
        <p title={item.title} className="truncate text-sm font-medium">
         {item.title}
        </p>
        <p className="text-muted-foreground text-xs">{item.importKind === 'video' ? 'Видео' : 'Изображение'}</p>
       </div>
       <LibraryPreview item={item} />
       {button('Применить', applyItem(item))}
      </li>
     ))}
    </ul>
   )}
   {results.length > pageSize && (
    <nav aria-label="Страницы моих обоев" className="flex items-center justify-between">
     <Button type="button" variant="outline" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>
      Назад
     </Button>
     <span className="text-xs">
      {page + 1} / {Math.ceil(results.length / pageSize)}
     </span>
     <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={(page + 1) * pageSize >= results.length}
      onClick={() => setPage(page + 1)}
     >
      Дальше
     </Button>
    </nav>
   )}
  </section>
 );
}
