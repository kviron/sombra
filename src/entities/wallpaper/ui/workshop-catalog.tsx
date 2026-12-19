import {useCallback, useEffect, useRef, useState, type MouseEvent} from 'react';
import {FolderOpen, Star} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem, WallpaperCatalog} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {OptionsSelect} from '@/shared/ui/select';
import {FAVORITES, filterCatalog, PAGE_SIZE, readFavorites, workshopItem} from '../model/catalog';
import {setWallpaper} from '../model/wallpaper';

import {WorkshopOnline} from './workshop-online';
import {WorkshopPreview} from './workshop-preview';

const typeOptions = [
 {value: 'all', label: 'Все типы'},
 {value: 'video', label: 'Видео'},
 {value: 'image', label: 'Изображения'},
 {value: 'preview', label: 'Статичное превью'},
 {value: 'unsupported', label: 'Несовместимые'}
] as const;
const labels = {
 video: 'Видео',
 image: 'Изображение',
 preview: 'Статичное превью',
 unsupported: 'Нет доступного файла или превью'
};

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
 signInScope
}: {
 scope: string;
 onBusyChange?: (busy: boolean) => void;
 initiallyOpen?: boolean;
 embedded?: boolean;
 onClose?: () => void;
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
 const [tag, setTag] = useState('all');
 const [page, setPage] = useState(0);
 const [favoriteOnly, setFavoriteOnly] = useState(false);
 const [favorites, setFavorites] = useState(() => {
  try {
   return readFavorites(localStorage.getItem(FAVORITES));
  } catch {
   return new Set<string>();
  }
 });
 const tags = [...new Set(catalog?.items.flatMap(item => item.tags) ?? [])]
  .sort((a, b) => a.localeCompare(b))
  .slice(0, 80);
 const found = filterCatalog(catalog?.items ?? [], query, kind, tag, favoriteOnly ? favorites : undefined);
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
  setTag('all');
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
 function external(event: MouseEvent<HTMLAnchorElement>) {
  if (!native) return;
  event.preventDefault();
  void tauri.openExternal(event.currentTarget.href).catch(() => setError('Не удалось открыть Steam.'));
 }
 return (
  <section
   aria-label="Каталог обоев Wallpaper Engine"
   className="glass-panel border-glass-line grid gap-3 rounded-xl border p-3"
  >
   <header className="flex flex-wrap items-center justify-between gap-2">
    <div>
     <h3 className="text-sm font-semibold">Каталог Wallpaper Engine</h3>
     <p className="text-muted-foreground text-xs">
      Дополнительный источник: проекты Steam Workshop и DSH. Сцены и Web-обои доступны только как статичное превью.
     </p>
    </div>
    {!embedded && (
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
       if (!open && native) void run(async () => replace(await tauri.commands.wallpapers.readCatalog()));
      }}
     >
      {open ? 'Свернуть каталог' : 'Открыть каталог'}
     </Button>
    )}
   </header>
   {open && (
    <Tabs defaultValue={native ? 'installed' : 'online'} className="min-w-0">
     <TabsList aria-label="Источник обоев" className="w-full max-w-80">
      <TabsTrigger value="installed">Установленные</TabsTrigger>
      <TabsTrigger value="online">Steam Workshop</TabsTrigger>
     </TabsList>
     <TabsContent value="online" className="min-w-0">
      <WorkshopOnline
       installed={catalog?.items}
       onApply={apply}
       busyApplying={busy}
       onRefresh={
        native && catalog
         ? () => void run(async () => replace(await tauri.commands.wallpapers.readCatalog()))
         : undefined
       }
      />
     </TabsContent>
     <TabsContent value="installed" className="grid min-w-0 gap-3">
      <div className="grid gap-2">
       {native ? (
        <div className="flex flex-wrap items-center gap-2">
         <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
           void run(async () => {
            const next = await tauri.commands.wallpapers.pickCatalog();
            if (next) replace(next);
           })
          }
         >
          <FolderOpen />
          {catalog ? 'Сменить папку' : 'Выбрать папку Workshop или DSH'}
         </Button>
         {catalog && (
          <>
           <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(async () => replace(await tauri.commands.wallpapers.readCatalog()))}
           >
            Обновить
           </Button>
           <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
             void run(async () => {
              await tauri.commands.wallpapers.forgetCatalog();
              replace(null);
             })
            }
           >
            Отключить папку
           </Button>
          </>
         )}
        </div>
       ) : (
        <p className="text-muted-foreground text-xs">Просмотр локальной папки доступен в настольной Sombra.</p>
       )}
       {native && !catalog && (
        <p className="text-muted-foreground text-xs">
         Выбери папку <code>steamapps/workshop/content/431960</code> или <code>.dsh-wallpaper-engine/uploads</code>.
         Файлы останутся на компьютере.
        </p>
       )}
       {catalog && (
        <p className="text-muted-foreground text-xs">
         Папка «{catalog.folder}» · {catalog.items.length} проектов{catalog.limited ? ' (показана часть)' : ''}
        </p>
       )}
      </div>
      {catalog && (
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
        className="min-w-0"
       />
      )}
      {catalog && (
       <div className="flex flex-wrap items-center gap-2">
        <div className="max-w-48 min-w-32 flex-1">
         <OptionsSelect
          label="Тип обоев"
          value={kind}
          options={typeOptions}
          onValueChange={value => {
           setKind(value);
           setPage(0);
          }}
         />
        </div>
        {tags.length > 0 && (
         <div className="max-w-48 min-w-32 flex-1">
          <OptionsSelect
           label="Тег обоев"
           value={tag}
           options={[{value: 'all', label: 'Все теги'}, ...tags.map(t => ({value: t, label: t}))]}
           onValueChange={value => {
            setTag(value);
            setPage(0);
           }}
          />
         </div>
        )}
        <Button
         type="button"
         size="sm"
         variant={favoriteOnly ? 'default' : 'outline'}
         aria-pressed={favoriteOnly}
         onClick={() => {
          setFavoriteOnly(!favoriteOnly);
          setPage(0);
         }}
        >
         <Star />
         Избранное
        </Button>
       </div>
      )}
      {catalog && found.length === 0 && <p className="text-muted-foreground text-xs">Подходящих проектов нет.</p>}
      {visible.length > 0 && (
       <ul className="grid grid-cols-1 gap-2 min-[540px]:grid-cols-2">
        {visible.map(item => (
         <li
          key={generation + ':' + item.id}
          className="border-glass-line bg-glass-content min-w-0 rounded-lg border p-2"
         >
          <CatalogPreview item={item} />
          <div className="mt-2 flex items-start justify-between gap-2">
           <div className="min-w-0">
            <p className="truncate text-sm font-medium" title={item.title}>
             {item.title}
            </p>
            <p className="text-muted-foreground truncate text-xs">
             {labels[item.importKind ?? 'unsupported']}
             {item.tags.length > 0 ? ' · ' + item.tags.slice(0, 2).join(', ') : ''}
            </p>
           </div>
           <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={'Избранное: ' + item.title}
            aria-pressed={favorites.has(item.id)}
            onClick={() => toggleFavorite(item.id)}
           >
            <Star className={favorites.has(item.id) ? 'fill-current' : undefined} />
           </Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
           <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !item.importKind}
            onClick={() => apply(item)}
           >
            {item.importKind === 'preview' ? 'Применить статичное превью' : 'Установить фон'}
           </Button>
           {onShare && (item.importKind === 'image' || item.previewMime) && (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => share(item)}>
             {item.importKind === 'image' ? 'Установить для группы' : 'Установить превью для группы'}
            </Button>
           )}
           <Button type="button" size="sm" variant="ghost" asChild>
            <a href={workshopItem(item.id)} target="_blank" rel="noopener noreferrer" onClick={external}>
             В Steam
            </a>
           </Button>
          </div>
         </li>
        ))}
       </ul>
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
