import {useWallpaperConfirmation} from './use-wallpaper-confirmation';
import {workshopWebMime} from '../model/web-wallpaper';
import {
 acknowledgeWorkshopCatalog,
 forgetRemovedWorkshopItem,
 startWorkshopTransfer,
 transferActive,
 useWorkshopCompletedItems,
 useWorkshopDownloaderStatus,
 useWorkshopTransfer
} from '../model/workshop-download';
import {removeWorkshopCopy} from '../model/workshop-active-removal';
import {overlayCompletedWorkshopItems} from '../model/workshop-installed';
import {useWorkshopSteamHandoff} from '../model/workshop-steam-handoff';
import {
 changeLocalCatalog,
 getLocalCatalogRevision,
 localCatalogCache,
 localCatalogIsChanging,
 scopedCatalogKey,
 useCatalogCacheEpoch,
 useLocalCatalogRevision
} from '../model/workshop-catalog-cache';
import {useCallback, useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {FolderOpen, Images, RefreshCw, Share2, Star, Unplug} from 'lucide-react';
import {toast} from 'sonner';
import {tauri} from '@/shared/api';
import type {CatalogItem, WallpaperCatalog} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle} from '@/shared/ui/empty';
import {Input} from '@/shared/ui/input';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {FilterOptionsMenu} from '@/shared/ui/dropdown-menu/options-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {
 FAVORITES,
 filterCatalog,
 INSTALLED_PAGE_SIZE,
 PAGE_SIZE,
 readFavorites,
 sortInstalledByAdded,
 workshopKind,
 workshopKinds
} from '../model/catalog';
import {
 beginWallpaperSelection,
 finishWallpaperSelection,
 currentWallpaperIntent,
 currentWallpaperSelection,
 setWallpaper,
 stageWallpaperApply,
 suspendWallpaperForRemoval
} from '../model/wallpaper';
import {sceneMime} from '../model/scene-format';
import {confirmPersonalWallpaperOverride} from '../model/workshop-manual-override';
import {workshopApplyFailureDetail} from '../model/workshop-apply-errors';

import {WorkshopDownloadOverlay} from './workshop-download';
import {WorkshopCardAction, WorkshopGrid, type WorkshopColumns} from './workshop-card';
import {WorkshopOnline} from './workshop-online';
import {WorkshopEntryCard} from './workshop-entry-card';
import {useWorkshopQuery, useWorkshopSearch} from '../model/workshop-search';
import {WorkshopColumnsMenu, WorkshopSearchDisclosure} from './workshop-toolbar';

const columnsKey = 'sombra.wallpaper.catalog.columns.v1';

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
    render={<Button type="button" size="icon-sm" variant={pressed ? 'secondary' : 'ghost'} />}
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

type WorkshopCatalogProps = {
 scope: string;
 onBusyChange?: (busy: boolean) => void;
 initiallyOpen?: boolean;
 embedded?: boolean;
 onClose?: () => void;
 applyToSelf?: boolean;
 onShare?: (file: File, signal: AbortSignal) => Promise<void>;
 signInScope?: string;
};

export function WorkshopCatalog(props: WorkshopCatalogProps) {
 const epoch = useCatalogCacheEpoch();
 return <WorkshopCatalogContent key={JSON.stringify([epoch, props.scope, props.signInScope])} {...props} />;
}

function WorkshopCatalogContent({
 scope,
 onBusyChange,
 initiallyOpen = false,
 embedded = false,
 onClose,
 onShare,
 applyToSelf = false,
 signInScope
}: WorkshopCatalogProps) {
 const {confirm, confirmation} = useWallpaperConfirmation();
 const native = tauri.isTauri();
 const applyToastId = 'workshop-apply-' + useId();
 const [open, setOpen] = useState(initiallyOpen);
 const [columns, setColumns] = useState<WorkshopColumns>(() => {
  try {
   return localStorage.getItem(columnsKey) === '3' ? 3 : 4;
  } catch {
   return 4;
  }
 });
 function chooseColumns(value: WorkshopColumns) {
  setColumns(value);
  try {
   localStorage.setItem(columnsKey, String(value));
  } catch {
   // Keep the choice for this session.
  }
 }

 const cacheKey = scopedCatalogKey('local', scope, signInScope ?? '');
 const localRevision = useLocalCatalogRevision();
 const [catalogSnapshot, setCatalog] = useState(() => (native ? localCatalogCache.get(cacheKey) : undefined));
 const [confirmedRevision, setConfirmedRevision] = useState<number>();
 const localConfirmed = confirmedRevision === localRevision && !localCatalogIsChanging();
 const localActionsAllowed = () => confirmedRevision === getLocalCatalogRevision() && !localCatalogIsChanging();
 const pendingDownloads = useWorkshopCompletedItems();
 const catalog = overlayCompletedWorkshopItems(catalogSnapshot ?? null, pendingDownloads);
 const reads = useRef(0);
 const observedRevision = useRef(localRevision);
 const [generation, setGeneration] = useState(0);
 const [busy, setBusy] = useState(false);
 const lock = useRef(false);
 const shareRequest = useRef<AbortController>(null);
 const applyRequest = useRef<AbortController>(null);
 const removeRequest = useRef<AbortController>(null);
 useEffect(() => {
  if (!open) return;
  const cancel = () => {
   applyRequest.current?.abort();
   removeRequest.current?.abort();
   toast.dismiss(applyToastId);
  };
  window.addEventListener('authchange', cancel);
  return () => {
   cancel();
   window.removeEventListener('authchange', cancel);
  };
 }, [open, scope, signInScope, applyToastId]);
 useEffect(
  () => () => {
   reads.current += 1;
   shareRequest.current?.abort();
  },
  []
 );
 const [error, setError] = useState('');
 const [catalogError, setCatalogError] = useState('');
 const visibleError = error || catalogError;
 const [status, setStatus] = useState('');
 const [kind, setKind] = useState('all');
 const [page, setPage] = useState(0);
 const [tab, setTab] = useState(native ? 'installed' : 'online');
 const onlineSearch = useWorkshopSearch(open && tab === 'online', JSON.stringify([scope, signInScope]));
 const localSearch = useWorkshopQuery(open && tab !== 'online');
 const query = localSearch.query;
 useEffect(() => setPage(0), [query]);
 const workshopTab = useRef<HTMLButtonElement>(null);
 const catalogScroller = useRef<HTMLDivElement>(null);
 const [toolbarActions, setToolbarActions] = useState<HTMLDivElement | null>(null);
 const [toolbarControls, setToolbarControls] = useState<HTMLDivElement | null>(null);
 function selectTab(value: string) {
  setTab(value);
  setPage(0);
  if (catalogScroller.current) catalogScroller.current.scrollTop = 0;
 }
 const installedEmpty =
  tab === 'installed' && catalogSnapshot !== undefined && !catalog?.items.length && !busy && !visibleError;
 const [favorites, setFavorites] = useState(() => {
  try {
   return readFavorites(localStorage.getItem(FAVORITES));
  } catch {
   return new Set<string>();
  }
 });
 const filtered = filterCatalog(catalog?.items ?? [], query, kind, 'all', tab === 'favorites' ? favorites : undefined);
 const found = tab === 'installed' ? sortInstalledByAdded(filtered) : filtered;
 const pageSize = tab === 'installed' ? INSTALLED_PAGE_SIZE : PAGE_SIZE;
 const pageIndex = Math.min(page, Math.max(0, Math.ceil(found.length / pageSize) - 1));
 const visible = found.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);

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
 const commitCatalogRead = useCallback(
  (snapshot: WallpaperCatalog | null, revision: number) => {
   if (revision !== getLocalCatalogRevision() || localCatalogIsChanging()) return;
   localCatalogCache.set(cacheKey, snapshot);
   setCatalog(snapshot);
   setConfirmedRevision(revision);
   setCatalogError('');
   acknowledgeWorkshopCatalog(snapshot);
  },
  [cacheKey]
 );
 const readCatalog = useCallback(async () => {
  if (localCatalogIsChanging()) return;
  const revision = getLocalCatalogRevision();
  const request = ++reads.current;
  try {
   const snapshot = await tauri.commands.wallpapers.readCatalog();
   if (request === reads.current) commitCatalogRead(snapshot, revision);
  } catch (reason) {
   if (request === reads.current && revision === getLocalCatalogRevision())
    setCatalogError(reason instanceof Error ? reason.message : String(reason));
  }
 }, [commitCatalogRead]);
 useEffect(() => {
  if (!open || !native || tab !== 'installed' || localCatalogIsChanging()) return;
  let lastScan = -Infinity;
  const refreshInstalled = () => {
   if (document.visibilityState !== 'visible' || performance.now() - lastScan < 750) return;
   lastScan = performance.now();
   void readCatalog();
  };
  refreshInstalled();
  window.addEventListener('focus', refreshInstalled);
  document.addEventListener('visibilitychange', refreshInstalled);
  return () => {
   window.removeEventListener('focus', refreshInstalled);
   document.removeEventListener('visibilitychange', refreshInstalled);
  };
 }, [open, native, tab, readCatalog, localRevision]);
 useEffect(() => {
  if (!open || !native || localCatalogIsChanging() || observedRevision.current === localRevision) return;
  observedRevision.current = localRevision;
  if (tab !== 'installed') void readCatalog();
 }, [open, native, tab, readCatalog, localRevision]);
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
 async function apply(item: CatalogItem, poster = false) {
  if (!localActionsAllowed()) return;
  const revision = getLocalCatalogRevision();
  const stopQueue = await confirmPersonalWallpaperOverride(scope, signInScope, confirm);
  if (!stopQueue || !localActionsAllowed() || revision !== getLocalCatalogRevision()) return;
  void run(async () => {
   const initial = currentWallpaperSelection(scope);
   const intent = beginWallpaperSelection(scope);
   const stillCurrent = () => currentWallpaperIntent(scope) === intent && currentWallpaperSelection(scope) === initial;
   const request = new AbortController();
   applyRequest.current?.abort();
   applyRequest.current = request;
   try {
    const copyRequest = !poster && item.importKind === 'scene' ? crypto.randomUUID().replaceAll('-', '') : undefined;
    const cancelCopy = () => {
     if (copyRequest) void tauri.commands.wallpapers.cancelSceneCopy(copyRequest).catch(() => {});
    };
    request.signal.addEventListener('abort', cancelCopy, {once: true});
    const asset = await tauri.commands.wallpapers
     .importCatalog(item.id, false, {poster, sceneCopyRequest: copyRequest})
     .catch(error => {
      if (!request.signal.aborted) throw error;
     })
     .finally(() => request.signal.removeEventListener('abort', cancelCopy));
    if (!asset) return;
    const selection = {mode: 'custom', asset} as const;
    let stage: ReturnType<typeof stageWallpaperApply> | undefined;
    let committed = false;
    try {
     if (revision !== getLocalCatalogRevision() || !stillCurrent()) request.abort();
     request.signal.throwIfAborted();
     if (stopQueue.requiresFrame || asset.mime === sceneMime || asset.mime === workshopWebMime) {
      stage = stageWallpaperApply(scope, selection, request.signal);
      await stage.ready;
     }
     request.signal.throwIfAborted();
     if (revision !== getLocalCatalogRevision() || !stillCurrent()) {
      request.abort();
      request.signal.throwIfAborted();
     }
     await setWallpaper(scope, selection, signInScope);
     committed = true;
     stopQueue.onCommitted();
     setStatus('Установлены обои: ' + item.title + '.');
    } catch (reason) {
     await tauri.commands.wallpapers.remove(asset.id).catch(() => {});
     if (!request.signal.aborted) throw reason;
    } finally {
     stage?.settle(committed);
    }
   } catch (reason) {
    if (
     !request.signal.aborted &&
     applyRequest.current === request &&
     revision === getLocalCatalogRevision() &&
     stillCurrent()
    ) {
     toast.error('Не удалось установить фон', {id: applyToastId, description: workshopApplyFailureDetail(reason)});
    }
   } finally {
    finishWallpaperSelection(scope, intent);
    if (applyRequest.current === request) applyRequest.current = null;
   }
  });
 }
 async function share(item: CatalogItem) {
  if (!onShare || !localActionsAllowed()) return;
  if (
   !(await confirm(
    'Это заменит общий фон группы. Подтверди, что у тебя есть право делиться этим изображением с её участниками.'
   ))
  )
   return;
  if (!localActionsAllowed()) return;
  const revision = getLocalCatalogRevision();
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
    if (!request.signal.aborted && revision === getLocalCatalogRevision()) {
     await onShare(file, request.signal);
     if (!request.signal.aborted) setStatus('Общий фон группы обновлён.');
    }
   } finally {
    if (shareRequest.current === request) shareRequest.current = null;
   }
  });
 }
 const refresh = () => void run(readCatalog);
 const scanPendingDownload = useCallback(
  async (id: string, signal: AbortSignal) => {
   const folder = catalog?.folder;
   if (!folder || signal.aborted || lock.current || !localConfirmed || localCatalogIsChanging()) return false;
   const revision = getLocalCatalogRevision();
   const startedAfter = reads.current;
   const fresh = await tauri.commands.wallpapers.readCatalog();
   if (
    signal.aborted ||
    lock.current ||
    revision !== getLocalCatalogRevision() ||
    startedAfter !== reads.current ||
    fresh?.folder !== folder
   )
    return false;
   if (!fresh.items.some(item => item.id === id && item.importKind)) return false;
   // This confirmed scan is now authoritative. Older full reads must not erase the found download.
   reads.current += 1;
   commitCatalogRead(fresh, revision);
   return true;
  },
  [catalog?.folder, commitCatalogRead, localConfirmed]
 );
 const steamHandoff = useWorkshopSteamHandoff(
  native && open && localConfirmed && catalog?.folder ? scanPendingDownload : undefined,
  generation
 );
 const pick = () =>
  void run(async () => {
   const next = await changeLocalCatalog(() => tauri.commands.wallpapers.pickCatalog());
   if (next) {
    setGeneration(n => n + 1);
    setPage(0);
   }
   await readCatalog();
  });
 const repairStatus = useWorkshopDownloaderStatus();
 const transfer = useWorkshopTransfer();
 function repair(item: CatalogItem) {
  return item.retryDownload
   ? {
      disabled: transferActive(transfer) || repairStatus !== 'ready',
      start: () =>
       void startWorkshopTransfer(
        {
         id: item.id,
         title: item.title,
         kind: workshopKind(item.kind, item.tags, item.importKind),
         tags: item.tags,
         previewUrl: null
        },
        true
       )
     }
   : undefined;
 }
 async function removeDownloaded(item: CatalogItem) {
  if (!localActionsAllowed() || !item.managed) return;
  const revision = getLocalCatalogRevision();
  if (
   !(await confirm('Удалить скачанную в Sombra копию «' + item.title + '»?')) ||
   !localActionsAllowed() ||
   revision !== getLocalCatalogRevision()
  )
   return;
  void run(async () => {
   const request = new AbortController();
   removeRequest.current = request;
   const result = await changeLocalCatalog(async () => {
    const outcome = await removeWorkshopCopy(item.id, request.signal, {
     current: () => currentWallpaperSelection(scope),
     intent: () => currentWallpaperIntent(scope),
     clear: () => setWallpaper(scope, undefined, signInScope),
     lookup: tauri.commands.wallpapers.workshopOrigin,
     prepare: tauri.commands.wallpapers.prepareWorkshopRemoval,
     suspend: (selection, asset) => suspendWallpaperForRemoval(scope, selection, asset),
     commit: tauri.commands.wallpapers.commitWorkshopRemoval,
     release: tauri.commands.wallpapers.releaseWorkshopRemoval,
     removeInactive: tauri.commands.wallpapers.removeManagedWorkshopItem,
     wait: () => new Promise(resolve => window.setTimeout(resolve, 120))
    });
    forgetRemovedWorkshopItem(item.id);
    return outcome;
   })
    .catch(reason => {
     if (request.signal.aborted) return undefined;
     if (reason === 'workshop-in-use')
      throw new Error('Фон используется в другом окне или вкладке. Закройте его предпросмотр и попробуйте снова.');
     if (reason === 'workshop-origin-unconfirmed')
      throw new Error(
       'Не удалось подтвердить, что установлен именно этот экземпляр. Выберите другой фон и повторите удаление.'
      );
     throw reason;
    })
    .finally(() => {
     if (removeRequest.current === request) removeRequest.current = null;
    });
   if (!result || request.signal.aborted) return;
   setCatalog(current =>
    current ? {...current, items: current.items.filter(entry => entry.id !== item.id)} : current
   );
   await readCatalog();
   if (result.fallbackNotSaved)
    setStatus('Копия убрана из каталога, но не удалось сохранить стандартный фон. Выберите фон снова.');
   else if (result.outcome === 'cleanupPending')
    setStatus('Копия скрыта из каталога. Занятые файлы будут удалены позже, если они освободятся.');
  });
 }
 const card = (item: CatalogItem) => (
  <WorkshopEntryCard
   key={generation + ':' + item.id}
   entry={{local: item}}
   localConfirmed={localConfirmed}
   repair={localConfirmed ? repair(item) : undefined}
   transferring={transfer?.item.id === item.id && transferActive(transfer)}
   overlay={transfer?.item.id === item.id && <WorkshopDownloadOverlay transfer={transfer} />}
   applyToSelf={applyToSelf}
   busy={busy}
   onApply={apply}
   onRemove={removeDownloaded}
   favorite={localConfirmed ? {selected: favorites.has(item.id), toggle: () => toggleFavorite(item.id)} : undefined}
   extra={
    localConfirmed && (
     <WorkshopCardAction
      label={'Избранное: ' + item.title}
      tip="Избранное"
      pressed={favorites.has(item.id)}
      onClick={() => toggleFavorite(item.id)}
     >
      <Star className={favorites.has(item.id) ? 'fill-current' : undefined} />
     </WorkshopCardAction>
    )
   }
   secondary={
    localConfirmed &&
    onShare &&
    (item.importKind === 'image' || item.previewMime) && (
     <WorkshopCardAction
      label={item.importKind === 'image' ? 'Установить для группы' : 'Установить превью для группы'}
      disabled={busy}
      onClick={() => share(item)}
     >
      <Share2 aria-hidden />
     </WorkshopCardAction>
    )
   }
  />
 );
 const localItems = (
  <>
   {catalog && !installedEmpty && found.length === 0 && (
    <p className="text-muted-foreground text-xs">
     {tab === 'favorites' && favorites.size === 0 ? 'Пока нет избранных обоев.' : 'Ничего не найдено.'}
    </p>
   )}
   {installedEmpty && (
    <Empty className="min-h-36 content-center">
     <EmptyHeader>
      <EmptyMedia>
       <Images aria-hidden="true" />
      </EmptyMedia>
      <EmptyTitle>Нет установленных фонов</EmptyTitle>
     </EmptyHeader>
     <EmptyContent>
      <Button
       type="button"
       size="sm"
       onClick={() => {
        selectTab('online');
        workshopTab.current?.focus();
       }}
      >
       Перейти в каталог
      </Button>
     </EmptyContent>
    </Empty>
   )}
   {visible.length > 0 && <WorkshopGrid columns={columns}>{visible.map(card)}</WorkshopGrid>}
   {found.length > pageSize && (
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
      {pageIndex + 1} / {Math.ceil(found.length / pageSize)}
     </span>
     <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={(pageIndex + 1) * pageSize >= found.length}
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
    embedded
     ? 'flex min-h-0 min-w-0 flex-1 flex-col'
     : 'glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3'
   }
  >
   {confirmation}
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
       if (!open && native && tab !== 'installed') refresh();
      }}
     >
      {open ? 'Свернуть каталог' : 'Открыть каталог'}
     </Button>
    </header>
   )}
   {open && (
    <Tabs value={tab} onValueChange={selectTab} className={embedded ? 'min-h-0 min-w-0 flex-1 gap-0' : 'min-w-0'}>
     <div data-slot="workshop-toolbar" className="border-glass-line grid shrink-0 gap-2 border-b px-3 py-2">
      <div className="flex min-w-0 items-center justify-between gap-1.5 max-[480px]:flex-wrap">
       <TabsList
        variant="line"
        aria-label="Источник обоев"
        className="h-auto w-fit max-w-full min-w-0 flex-wrap gap-y-1 max-[480px]:flex-none [&_[role=tab]]:shrink-0"
       >
        {native && <TabsTrigger value="installed">Установленные</TabsTrigger>}
        <TabsTrigger ref={workshopTab} value="online">
         Steam Workshop
        </TabsTrigger>
        {native && <TabsTrigger value="favorites">Избранное</TabsTrigger>}
       </TabsList>
       <div className="flex min-w-0 flex-[0_1_17rem] items-center justify-end gap-1 [&>button]:shrink-0">
        <div ref={setToolbarActions} className="grid min-w-0 empty:hidden" />
        <WorkshopColumnsMenu columns={columns} onChange={chooseColumns} />
       </div>
      </div>
      <div ref={setToolbarControls} className="grid min-w-0 gap-2 empty:hidden" />
      {tab !== 'online' && catalog && (
       <>
        <WorkshopSearchDisclosure
         container={toolbarActions}
         open={localSearch.expanded}
         onOpenChange={localSearch.setExpanded}
         label="Поиск обоев"
         placeholder="Название, ID или тег"
         value={localSearch.draft}
         applied={!!query.trim()}
         onChange={localSearch.setDraft}
         onSubmit={localSearch.commit}
        />
        <div className="max-w-40 min-w-28">
         <FilterOptionsMenu
          label="Тип обоев"
          value={kind}
          options={workshopKinds}
          onValueChange={value => {
           setKind(value);
           setPage(0);
          }}
         />
        </div>
       </>
      )}
     </div>
     <div
      ref={catalogScroller}
      data-slot="workshop-catalog-scroll"
      className={
       embedded ? 'min-h-0 min-w-0 flex-1 [scrollbar-gutter:stable] space-y-3 overflow-y-auto p-3' : 'min-w-0 space-y-3'
      }
     >
      <TabsContent value="online" className="min-w-0">
       <WorkshopOnline
        toolbar={{actions: toolbarActions, controls: toolbarControls}}
        search={onlineSearch}
        installed={localConfirmed ? catalog?.items : undefined}
        columns={columns}
        onApply={apply}
        onRemove={removeDownloaded}
        onRepair={repair}
        applyToSelf={applyToSelf}
        busyApplying={busy}
        onRefresh={native ? refresh : undefined}
        favorites={favorites}
        onToggleFavorite={toggleFavorite}
        steamHandoff={steamHandoff}
       />
      </TabsContent>
      <TabsContent value="installed" className="min-w-0">
       <div className="grid gap-3">
        {!catalog && (
         <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          className="justify-self-start"
          onClick={pick}
         >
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
          <CatalogAction
           label={catalog.external === false ? 'Подключить папку Steam или DSH' : 'Сменить папку'}
           disabled={busy}
           onClick={pick}
          >
           <FolderOpen />
          </CatalogAction>
          <CatalogAction label="Проверить загрузки" disabled={busy} onClick={refresh}>
           <RefreshCw />
          </CatalogAction>
          {catalog.external !== false && (
           <CatalogAction
            label="Отключить папку"
            disabled={busy}
            onClick={() =>
             void run(async () => {
              await changeLocalCatalog(() => tauri.commands.wallpapers.forgetCatalog());
              setGeneration(n => n + 1);
              setPage(0);
              await readCatalog();
             })
            }
           >
            <Unplug />
           </CatalogAction>
          )}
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
      {busy && !visibleError && (
       <p className="text-muted-foreground text-xs" role="status">
        Работаю с каталогом…
       </p>
      )}
      <p role="status" className="text-muted-foreground text-xs" hidden={!status}>
       {status}
      </p>
      {visibleError && (
       <p role="alert" className="text-destructive text-xs">
        {visibleError}
       </p>
      )}
     </div>
    </Tabs>
   )}
  </section>
 );
}
