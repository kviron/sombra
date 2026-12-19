import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {Check, Download, ExternalLink, RefreshCw, Search} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem, SteamWorkshopItem, SteamWorkshopSort, WorkshopKind} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {workshopDownloadTip, workshopBrowse, workshopItem, workshopKind, workshopKinds} from '../model/catalog';
import {workshopService} from '../model/workshop-service';
import {watchWorkshopDownload} from '../model/pending-workshop-download';
import {WorkshopCard, WorkshopCardAction, WorkshopGrid, type WorkshopColumns} from './workshop-card';
import {LocalWorkshopPreview, WorkshopPreview} from './workshop-preview';
import {WorkshopDownloadDetails} from './workshop-download';
import {WorkshopStaticPreview} from './workshop-static-preview';
import {
 startWorkshopTransfer,
 transferActive,
 useWorkshopDownloaderStatus,
 useWorkshopTransfer
} from '../model/workshop-download';

const sorts = [
 {value: 'relevance', label: 'По умолчанию'},
 {value: 'recent', label: 'Новые'},
 {value: 'updated', label: 'Недавно обновлены'},
 {value: 'subscribed', label: 'По подписчикам'},
 {value: 'trending', label: 'В тренде'},
 {value: 'rated', label: 'По оценке'}
] as const;
const MIN_SEARCH_GAP = 2100;
const MAX_RESULTS = 96;

type Results = {key: string; items: SteamWorkshopItem[]; cursor?: string; error?: string};

export function WorkshopOnline({
 installed,
 columns,
 onApply,
 applyToSelf = false,
 busyApplying,
 onRefresh,
 onDownloaded,
 scanPendingDownload
}: {
 installed?: CatalogItem[];
 columns: WorkshopColumns;
 onApply: (item: CatalogItem) => void;
 applyToSelf?: boolean;
 busyApplying: boolean;
 onRefresh?: () => void;
 onDownloaded?: (item: CatalogItem) => void;
 scanPendingDownload?: (id: string, signal: AbortSignal) => Promise<boolean>;
}) {
 const [availability, setAvailability] = useState<'checking' | 'ready' | 'off' | 'error'>('checking');
 const [supportsFilters, setSupportsFilters] = useState(false);
 const [draft, setDraft] = useState('');
 const [query, setQuery] = useState('');
 const [kind, setKind] = useState('all');
 const [sort, setSort] = useState('relevance');
 const [revision, setRevision] = useState(0);
 const [results, setResults] = useState<Results>();
 const [page, setPage] = useState<{key: string; cursor: string}>();
 const [steamError, setSteamError] = useState('');
 const [steamOpened, setSteamOpened] = useState(false);
 const downloader = useWorkshopDownloaderStatus();
 const transfer = useWorkshopTransfer();
 const activeTransfer = transferActive(transfer);
 const completed = transfer?.state.phase === 'complete' ? transfer.state.entry : undefined;
 const lastSearch = useRef(Number.NEGATIVE_INFINITY);
 const queryKey = JSON.stringify([query, kind, sort, revision]);
 const cursor = page?.key === queryKey ? page.cursor : undefined;
 const visible = results?.key === queryKey ? results : undefined;
 const downloadWatch = useRef<ReturnType<typeof watchWorkshopDownload> | null>(null);

 // A job can finish with the catalog closed. Its native result is available immediately
 // when the user returns, even if the first catalog read is still in flight.
 useEffect(() => {
  if (completed) onDownloaded?.(completed);
 }, [completed, onDownloaded]);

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

 useEffect(() => {
  let active = true;
  void workshopService
   .status()
   .then(result => {
    if (!active) return;
    setSupportsFilters(result.catalogFilters === true);
    setAvailability(result.configured ? 'ready' : 'off');
   })
   .catch(() => {
    if (active) setAvailability('error');
   });
  return () => {
   active = false;
  };
 }, []);

 useEffect(() => {
  if (availability !== 'ready') return;
  let active = true;
  const timer = window.setTimeout(
   () => {
    lastSearch.current = performance.now();
    void workshopService
     .search({
      query,
      ...(supportsFilters
       ? {kind: kind === 'all' ? undefined : (kind as WorkshopKind), sort: sort as SteamWorkshopSort, cursor}
       : {})
     })
     .then(result => {
      if (!active) return;
      if (!result.configured) {
       setAvailability('off');
       return;
      }
      setResults(previous => {
       const items = cursor && previous?.key === queryKey ? previous.items : [];
       const distinct = new Map([...items, ...result.items].map(item => [item.id, item]));
       return {
        key: queryKey,
        items: [...distinct.values()].slice(0, MAX_RESULTS),
        cursor:
         distinct.size < MAX_RESULTS && result.nextCursor !== cursor ? (result.nextCursor ?? undefined) : undefined
       };
      });
     })
     .catch(reason => {
      if (!active) return;
      setResults(previous => ({
       key: queryKey,
       items: cursor && previous?.key === queryKey ? previous.items : [],
       error: reason instanceof Error ? reason.message : String(reason)
      }));
     });
   },
   Math.max(0, MIN_SEARCH_GAP - (performance.now() - lastSearch.current))
  );
  return () => {
   active = false;
   window.clearTimeout(timer);
  };
 }, [availability, cursor, kind, query, queryKey, sort, supportsFilters]);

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

 const listed = visible?.items ?? [];
 const shown = transfer && !listed.some(item => item.id === transfer.item.id) ? [transfer.item, ...listed] : listed;
 const showSteamLink = downloader === 'unsupported' || availability === 'off' || availability === 'error';

 return (
  <div className="grid min-w-0 gap-3">
   <form
    className="flex min-w-0 flex-wrap items-center gap-2"
    onSubmit={event => {
     event.preventDefault();
     setQuery(draft.trim());
     setRevision(value => value + 1);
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
        onValueChange={setKind}
       />
      </div>
      <div className="max-w-48 min-w-36 flex-1">
       <OptionsSelect
        label="Сортировка Steam"
        optionTooltips={false}
        value={sort}
        options={sorts}
        onValueChange={setSort}
       />
      </div>
     </>
    )}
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
   {(availability === 'checking' || (availability === 'ready' && !visible)) && (
    <p role="status" className="text-muted-foreground text-xs">
     Загружаю каталог…
    </p>
   )}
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
       (completed?.id === item.id ? completed : undefined) ?? installed?.find(project => project.id === item.id);
      return (
       <WorkshopCard
        key={item.id}
        title={item.title}
        onApply={
         !transferActive(job) && match?.importKind && match.importKind !== 'preview' ? () => onApply(match) : undefined
        }
        busyApplying={busyApplying}
        details={
         <>
          {job && <WorkshopDownloadDetails transfer={job} />}
          {match && !transferActive(job) && (
           <WorkshopStaticPreview item={match} busy={busyApplying} onApply={() => onApply(match)} />
          )}
         </>
        }
        kind={workshopKind(match?.kind ?? item.kind ?? undefined, item.tags, match?.importKind)}
        preview={
         match ? (
          <LocalWorkshopPreview key={match.id} item={match} fallback={item.previewUrl} />
         ) : (
          <WorkshopPreview src={item.previewUrl} title={item.title} />
         )
        }
       >
        {transferActive(job) ? (
         <span className="text-xs text-white">Загрузка</span>
        ) : match?.importKind === 'preview' ? null : match?.importKind ? (
         <WorkshopCardAction
          label={applyToSelf ? 'Установить для себя' : 'Установить фон'}
          disabled={busyApplying}
          onClick={() => onApply(match)}
         >
          <Check aria-hidden />
         </WorkshopCardAction>
        ) : match ? (
         <span className="text-xs text-white" title="Sombra не поддерживает этот формат или размер">
          Скачано
         </span>
        ) : job ? null : downloader === 'ready' ? (
         <WorkshopCardAction
          label={'Скачать: ' + item.title}
          tip={workshopDownloadTip('Скачать в Sombra', item.publishedFileBytes)}
          download
          disabled={activeTransfer}
          onClick={() => void startWorkshopTransfer(item)}
         >
          <Download aria-hidden />
         </WorkshopCardAction>
        ) : downloader === 'unsupported' ? (
         <WorkshopCardAction
          label="Скачать через Steam"
          tip={workshopDownloadTip('Скачать через Steam: откроется страница подписки', item.publishedFileBytes)}
          download
          href={{url: workshopItem(item.id), onClick: event => openItem(event, item.id)}}
         >
          <Download aria-hidden />
         </WorkshopCardAction>
        ) : null}
       </WorkshopCard>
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
     disabled={cursor === visible.cursor}
     onClick={() => visible.cursor && setPage({key: queryKey, cursor: visible.cursor})}
    >
     {cursor === visible.cursor ? 'Загружаю…' : 'Показать ещё'}
    </Button>
   )}
  </div>
 );
}
