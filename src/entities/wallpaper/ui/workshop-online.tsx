import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {ExternalLink, RefreshCw, Search} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {workshopBrowse, workshopKinds} from '../model/catalog';
import {useWorkshopSearch, workshopSorts} from '../model/workshop-search';
import {watchWorkshopDownload} from '../model/pending-workshop-download';
import {WorkshopGrid, WorkshopGridSkeleton, type WorkshopColumns} from './workshop-card';
import {WorkshopEntryCard} from './workshop-entry-card';
import {WorkshopDownloadOverlay} from './workshop-download';
import {
 startWorkshopTransfer,
 transferActive,
 useWorkshopDownloaderStatus,
 useWorkshopTransfer
} from '../model/workshop-download';

export function WorkshopOnline({
 installed,
 columns,
 onApply,
 onRemove,
 applyToSelf = false,
 busyApplying,
 onRefresh,
 favorites,
 onToggleFavorite,
 scanPendingDownload
}: {
 installed?: CatalogItem[];
 columns: WorkshopColumns;
 onApply: (item: CatalogItem) => void;
 onRemove?: (item: CatalogItem) => void;
 applyToSelf?: boolean;
 busyApplying: boolean;
 onRefresh?: () => void;
 favorites?: ReadonlySet<string>;
 onToggleFavorite?: (id: string) => void;
 scanPendingDownload?: (id: string, signal: AbortSignal) => Promise<boolean>;
}) {
 const {availability, supportsFilters, draft, setDraft, kind, sort, visible, items: listed, pendingFirstPage, cursor, submit, selectKind, selectSort, nextPage} =
  useWorkshopSearch();
 const [steamError, setSteamError] = useState('');
 const [steamOpened, setSteamOpened] = useState(false);
 const downloader = useWorkshopDownloaderStatus();
 const transfer = useWorkshopTransfer();
 const activeTransfer = transferActive(transfer);
 const downloadWatch = useRef<ReturnType<typeof watchWorkshopDownload> | null>(null);

 useEffect(() => {
  if (!scanPendingDownload) return;
  const foreground = () => document.visibilityState === 'visible' && document.hasFocus();
  const watcher = watchWorkshopDownload({foreground, scan: scanPendingDownload});
  function visibility() {
   if (foreground()) watcher.enter();
   else watcher.leave();
  }
  downloadWatch.current = watcher;
  window.addEventListener('focus', watcher.enter);
  window.addEventListener('blur', watcher.leave);
  document.addEventListener('visibilitychange', visibility);
  return () => {
   downloadWatch.current = null;
   watcher.dispose();
   window.removeEventListener('focus', watcher.enter);
   window.removeEventListener('blur', watcher.leave);
   document.removeEventListener('visibilitychange', visibility);
  };
 }, [scanPendingDownload]);

 function external(event: MouseEvent<HTMLAnchorElement>) {
  if (!tauri.isTauri()) return;
  event.preventDefault();
  const url = event.currentTarget.href;
  void tauri.openExternal(url).catch(() => setSteamError('Не удалось открыть Steam.'));
 }
 function openItem(event: MouseEvent<HTMLAnchorElement>, id: string) {
  setSteamError('');
  if (!tauri.isTauri()) {
   setSteamOpened(true);
   return;
  }
  event.preventDefault();
  const url = event.currentTarget.href;
  const handoff = () => tauri.commands.wallpapers.openSteamWorkshopItem(id).catch(() => tauri.openExternal(url));
  void (downloadWatch.current ? downloadWatch.current.handoff(id, handoff) : handoff())
   .then(() => setSteamOpened(true))
   .catch(() => setSteamError('Не удалось открыть карточку Steam.'));
 }

 const showSkeleton = pendingFirstPage && listed.length === 0;
 const shown = transfer && !listed.some(item => item.id === transfer.item.id) ? [transfer.item, ...listed] : listed;
 const showSteamLink = (downloader !== 'checking' && downloader !== 'ready') || availability === 'off' || availability === 'error';

 return (
  <div className="grid min-w-0 gap-3">
   <form
    className="flex min-w-0 flex-wrap items-center gap-2"
    onSubmit={event => {
     event.preventDefault();
     submit();
    }}
   >
    <Input
     type="search"
     aria-label="Поиск в Steam Workshop"
     placeholder="Название обоев"
     value={draft}
     maxLength={100}
     onChange={event => setDraft(event.currentTarget.value)}
     className="min-w-32 flex-1"
    />
    <Button type="submit" size="sm" disabled={availability !== 'ready'}>
     <Search />
     Найти
    </Button>
   </form>
   <div className="flex min-w-0 flex-wrap items-center gap-2">
    {supportsFilters && availability === 'ready' && (
     <>
      <div className="max-w-40 min-w-28 flex-1">
       <OptionsSelect
        label="Тип обоев Steam"
        optionTooltips={false}
        value={kind}
        options={workshopKinds}
        onValueChange={selectKind}
       />
      </div>
      <div className="max-w-48 min-w-36 flex-1">
       <OptionsSelect
        label="Сортировка Steam"
        optionTooltips={false}
        value={sort}
        options={workshopSorts}
        onValueChange={selectSort}
       />
      </div>
     </>
    )}
    {downloader === 'integrityFailed' && <p role="status">Помощник Workshop не прошёл проверку. Доступно скачивание через Steam.</p>}
   {showSteamLink && (
     <Button type="button" size="sm" variant="outline" asChild>
      <a href={workshopBrowse(draft)} target="_blank" rel="noopener noreferrer" onClick={external}>
       <ExternalLink />
       Открыть Steam
      </a>
     </Button>
    )}
    {onRefresh && (
     <Tooltip>
      <TooltipTrigger
       render={<Button type="button" size="icon-sm" variant="ghost" />}
       aria-label="Проверить загрузки"
       disabled={busyApplying}
       onClick={onRefresh}
      >
       <RefreshCw />
      </TooltipTrigger>
      <TooltipContent>Проверить загрузки</TooltipContent>
     </Tooltip>
    )}
   </div>
   {pendingFirstPage && <p role="status" className="sr-only">Загружаю каталог…</p>}
   {showSkeleton && <WorkshopGridSkeleton columns={columns} />}
   {availability === 'off' && (
    <p className="text-muted-foreground text-xs">Онлайн-каталог выключен. Для загрузок можно открыть Steam.</p>
   )}
   {availability === 'error' && (
    <p className="text-muted-foreground text-xs">Онлайн-каталог недоступен. Можно открыть Steam.</p>
   )}
   {steamOpened && !steamError && (
    <p role="status" className="text-muted-foreground text-xs">
     В Steam нажми «Подписаться» и дождись загрузки.
     {onRefresh
      ? installed
        ? ' Вернись сюда: проверю, появился ли этот фон.'
        : ' Чтобы установить обои, укажи папку Steam во вкладке «Установленные».'
      : ' Установить загруженные обои можно в настольной Sombra.'}
    </p>
   )}
   {(steamError || visible?.error) && (
    <p role="alert" className="text-destructive text-xs">
     {steamError || visible?.error}
    </p>
   )}
   {visible && !visible.error && visible.items.length === 0 && (
    <p className="text-muted-foreground text-xs">Ничего не найдено.</p>
   )}
   {shown.length > 0 && (
    <WorkshopGrid columns={columns}>
     {shown.map(item => {
      const job = item.id === transfer?.item.id ? transfer : undefined;
      const match =
       installed?.find(project => project.id === item.id);
      return (
       <WorkshopEntryCard
        key={item.id}
        entry={{local: match, remote: {
         item, downloader, disabled: activeTransfer,
         download: () => void startWorkshopTransfer(item),
         openInSteam: event => openItem(event, item.id)
        }}}
        transferring={transferActive(job)}
        overlay={job && <WorkshopDownloadOverlay transfer={job} />}
        applyToSelf={applyToSelf}
        busy={busyApplying}
        onApply={onApply}
        onRemove={onRemove}
        favorite={match && onToggleFavorite ? {selected: !!favorites?.has(match.id), toggle: () => onToggleFavorite(match.id)} : undefined}
       />
      );
     })}
    </WorkshopGrid>
   )}
   {visible?.cursor && (
    <Button
     type="button"
     variant="outline"
     size="sm"
     className="justify-self-center"
     disabled={!visible.error && cursor === visible.cursor}
     onClick={nextPage}
    >
     {visible.error ? 'Повторить' : cursor === visible.cursor ? 'Загружаю…' : 'Показать ещё'}
    </Button>
   )}
  </div>
 );
}
