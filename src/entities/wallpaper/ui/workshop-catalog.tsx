import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {FolderOpen, RefreshCw, Star, Unplug} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem, WallpaperCatalog} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {OptionsSelect} from '@/shared/ui/select';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {FAVORITES, filterCatalog, PAGE_SIZE, readFavorites, workshopKind, workshopKinds} from '../model/catalog';
import {setWallpaper} from '../model/wallpaper';

import {WorkshopCard} from './workshop-card';
import {WorkshopOnline} from './workshop-online';
import {WorkshopPreview} from './workshop-preview';

function CatalogAction({
 label,
 disabled,
 pressed,
 onClick,
 children
}: {
 label: string;
 disabled?: boolean;
 pressed?: boolean;
 onClick: () => void;
 children: ReactNode;
}) {
 return (
  <Tooltip>
   <TooltipTrigger
    render={<Button type="button" size="icon-sm" variant="ghost" />}
    aria-label={label}
    aria-pressed={pressed}
    disabled={disabled}
    onClick={onClick}
   >
    {children}
   </TooltipTrigger>
   <TooltipContent>{label}</TooltipContent>
  </Tooltip>
 );
}

function CatalogPreview({item}: {item: CatalogItem}) {
 const [src, setSrc] = useState<string>();
 useEffect(() => {
  if (!item.previewMime) return;
  let active = true;
  let url: string | undefined;
  void tauri.commands.wallpapers
   .previewCatalog(item.id)
   .then(bytes => {
    if (!active) return;
    url = URL.createObjectURL(new Blob([bytes], {type: item.previewMime ?? undefined}));
    setSrc(url);
   })
   .catch(() => {});
  return () => {
   active = false;
   if (url) URL.revokeObjectURL(url);
  };
 }, [item.id, item.previewMime]);
 return <WorkshopPreview src={src} title={item.title} />;
}

export function WorkshopCatalog({
 scope,
 onBusyChange,
 initiallyOpen = false,
 embedded = false,
 onClose,
 onShare,
 onApplied,
 signInScope
}: {
 scope: string;
 onBusyChange?: (busy: boolean) => void;
 initiallyOpen?: boolean;
 embedded?: boolean;
 onClose?: () => void;
 onApplied?: () => void;
 onShare?: (file: File, signal: AbortSignal) => Promise<void>;
 signInScope?: string;
}) {
 const native = tauri.isTauri();
 const [open, setOpen] = useState(initiallyOpen);

 const [catalog, setCatalog] = useState<WallpaperCatalog | null>(null);
 const [generation, setGeneration] = useState(0);
 const [busy, setBusy] = useState(false);
 const lock = useRef(false);
 const shareRequest = useRef<AbortController>(null);
 useEffect(() => () => shareRequest.current?.abort(), []);
 const [error, setError] = useState('');
 const [status, setStatus] = useState('');
 const [query, setQuery] = useState('');
 const [kind, setKind] = useState('all');
 const [page, setPage] = useState(0);
 const [tab, setTab] = useState(native ? 'installed' : 'online');
 const [favorites, setFavorites] = useState(() => {
  try {
   return readFavorites(localStorage.getItem(FAVORITES));
  } catch {
   return new Set<string>();
  }
 });
 const found = filterCatalog(catalog?.items ?? [], query, kind, 'all', tab === 'favorites' ? favorites : undefined);
 const pageIndex = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE_SIZE) - 1));
 const visible = found.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE);

 const run = useCallback(
  async (action: () => Promise<void>) => {
   if (lock.current) return;
   lock.current = true;
   setBusy(true);
   onBusyChange?.(true);
   setError('');
   setStatus('');
   try {
    await action();
   } catch (cause) {
    setError(cause instanceof Error ? cause.message : String(cause));
   } finally {
    lock.current = false;
    setBusy(false);
    onBusyChange?.(false);
   }
  },
  [onBusyChange]
 );
 const replace = useCallback((value: WallpaperCatalog | null) => {
  setCatalog(value);
  setGeneration(n => n + 1);
  setPage(0);
 }, []);
 useEffect(() => {
  if (initiallyOpen && native) void run(async () => replace(await tauri.commands.wallpapers.readCatalog()));
 }, [initiallyOpen, native, replace, run]);
 function toggleFavorite(id: string) {
  const next = new Set(favorites);
  if (next.has(id)) next.delete(id);
  else if (next.size < 400) next.add(id);
  setFavorites(next);
  try {
   localStorage.setItem(FAVORITES, JSON.stringify([...next]));
  } catch {
   /* Session-only. */
  }
 }
 function apply(item: CatalogItem) {
  void run(async () => {
   const asset = await tauri.commands.wallpapers.importCatalog(item.id);
   await setWallpaper(scope, {mode: 'custom', asset}, signInScope);
   setStatus('Установлены обои: ' + item.title + '.');
   onApplied?.();
  });
 }
 function share(item: CatalogItem) {
  if (!onShare) return;
  if (
   !window.confirm(
    'Это заменит общий фон группы. Подтверди, что у тебя есть право делиться этим изображением с её участниками.'
   )
  )
   return;
  void run(async () => {
   const request = new AbortController();
   shareRequest.current = request;
   try {
    let file: File;
    if (item.importKind === 'image') {
     const asset = await tauri.commands.wallpapers.importCatalog(item.id);
     try {
      const bytes = await tauri.commands.wallpapers.read(asset.id);
      file = new File([bytes], item.title, {type: asset.mime});
     } finally {
      await tauri.commands.wallpapers.remove(asset.id).catch(() => {});
     }
    } else if (item.previewMime) {
     file = new File([await tauri.commands.wallpapers.previewCatalog(item.id)], item.title, {type: item.previewMime});
    } else {
     return;
    }
    if (!request.signal.aborted) {
     await onShare(file, request.signal);
     if (!request.signal.aborted) setStatus('Общий фон группы обновлён.');
    }
   } finally {
    if (shareRequest.current === request) shareRequest.current = null;
   }
  });
 }
 const refresh = () => void run(async () => replace(await tauri.commands.wallpapers.readCatalog()));
 const pick = () =>
  void run(async () => {
   const next = await tauri.commands.wallpapers.pickCatalog();
   if (next) replace(next);
  });
 const card = (item: CatalogItem) => (
  <WorkshopCard
   key={generation + ':' + item.id}
   title={item.title}
   kind={workshopKind(item.kind, item.tags, item.importKind)}
   preview={<CatalogPreview item={item} />}
   extra={
    <CatalogAction
     label={'Избранное: ' + item.title}
     pressed={favorites.has(item.id)}
     onClick={() => toggleFavorite(item.id)}
    >
     <Star className={favorites.has(item.id) ? 'fill-current' : undefined} />
    </CatalogAction>
   }
  >
   {item.importKind && (
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => apply(item)}>
     {item.importKind === 'preview' ? 'Поставить превью' : 'Установить фон'}
    </Button>
   )}
   {!item.importKind && <span className="text-muted-foreground text-xs">Нет файла для показа</span>}
   {onShare && (item.importKind === 'image' || item.previewMime) && (
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => share(item)}>
     {item.importKind === 'image' ? 'Установить для группы' : 'Установить превью для группы'}
    </Button>
   )}
  </WorkshopCard>
 );
 const localItems = (
  <>
   {catalog && (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
     <Input
      type="search"
      aria-label="Поиск обоев"
      placeholder="Название, ID или тег"
      value={query}
      maxLength={100}
      onChange={event => {
       setQuery(event.currentTarget.value);
       setPage(0);
      }}
      className="min-w-32 flex-1"
     />
     <div className="max-w-40 min-w-28 flex-1">
      <OptionsSelect
       label="Тип обоев"
       value={kind}
       options={workshopKinds}
       onValueChange={value => {
        setKind(value);
        setPage(0);
       }}
      />
     </div>
    </div>
   )}
   {catalog && found.length === 0 && (
    <p className="text-muted-foreground text-xs">
     {tab === 'favorites' && favorites.size === 0 ? 'Пока нет избранных обоев.' : 'Ничего не найдено.'}
    </p>
   )}
   {visible.length > 0 && (
    <ul className="grid grid-cols-1 gap-2 min-[540px]:grid-cols-2 min-[850px]:grid-cols-3">{visible.map(card)}</ul>
   )}
   {found.length > PAGE_SIZE && (
    <div className="flex items-center justify-between gap-2">
     <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pageIndex === 0}
      onClick={() => setPage(pageIndex - 1)}
     >
      Назад
     </Button>
     <span className="text-muted-foreground text-xs">
      {pageIndex + 1} / {Math.ceil(found.length / PAGE_SIZE)}
     </span>
     <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={(pageIndex + 1) * PAGE_SIZE >= found.length}
      onClick={() => setPage(pageIndex + 1)}
     >
      Дальше
     </Button>
    </div>
   )}
  </>
 );
 return (
  <section
   aria-label="Каталог обоев Wallpaper Engine"
   className={
    embedded ? 'grid min-w-0 gap-3' : 'glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3'
   }
  >
   {!embedded && (
    <header className="flex flex-wrap items-center justify-between gap-2">
     <h3 className="text-sm font-semibold">Каталог Wallpaper Engine</h3>
     <Button
      type="button"
      size="sm"
      variant="outline"
      aria-expanded={open}
      onClick={() => {
       if (open && onClose) {
        onClose();
        return;
       }
       setOpen(!open);
       if (!open && native) refresh();
      }}
     >
      {open ? 'Свернуть каталог' : 'Открыть каталог'}
     </Button>
    </header>
   )}
   {open && (
    <Tabs
     value={tab}
     onValueChange={value => {
      setTab(value);
      setPage(0);
     }}
     className="min-w-0"
    >
     <TabsList aria-label="Источник обоев" className="h-auto w-fit max-w-full flex-wrap gap-y-1">
      {native && <TabsTrigger value="installed">Установленные</TabsTrigger>}
      <TabsTrigger value="online">Steam Workshop</TabsTrigger>
      {native && <TabsTrigger value="favorites">Избранное</TabsTrigger>}
     </TabsList>
     <TabsContent value="online" className="min-w-0">
      <WorkshopOnline
       installed={catalog?.items}
       onApply={apply}
       busyApplying={busy}
       onRefresh={native && catalog ? refresh : undefined}
      />
     </TabsContent>
     <TabsContent value="installed" className="min-w-0">
      <div className="grid gap-3">
       {!catalog && (
        <Button type="button" size="sm" variant="outline" disabled={busy} className="justify-self-start" onClick={pick}>
         <FolderOpen />
         Выбрать папку Workshop или DSH
        </Button>
       )}
       {catalog && (
        <div className="flex min-w-0 items-center gap-1">
         <Input
          readOnly
          value={catalog.folder}
          title={catalog.folder}
          aria-label="Папка Workshop или DSH"
          className="min-w-0 flex-1 text-ellipsis"
         />
         <CatalogAction label="Сменить папку" disabled={busy} onClick={pick}>
          <FolderOpen />
         </CatalogAction>
         <CatalogAction label="Проверить загрузки" disabled={busy} onClick={refresh}>
          <RefreshCw />
         </CatalogAction>
         <CatalogAction
          label="Отключить папку"
          disabled={busy}
          onClick={() =>
           void run(async () => {
            await tauri.commands.wallpapers.forgetCatalog();
            replace(null);
           })
          }
         >
          <Unplug />
         </CatalogAction>
        </div>
       )}
       {catalog?.limited && <p className="text-muted-foreground text-xs">Показана часть папки.</p>}
       {localItems}
      </div>
     </TabsContent>
     <TabsContent value="favorites" className="min-w-0">
      <div className="grid gap-3">
       {!catalog && <p className="text-muted-foreground text-xs">Выбери папку во вкладке «Установленные».</p>}
       {localItems}
      </div>
     </TabsContent>
     {busy && !error && (
      <p className="text-muted-foreground text-xs" role="status">
       Работаю с каталогом…
      </p>
     )}
     <p role="status" className="text-muted-foreground text-xs" hidden={!status}>
      {status}
     </p>
     {error && (
      <p role="alert" className="text-destructive text-xs">
       {error}
      </p>
     )}
    </Tabs>
   )}
  </section>
 );
}
