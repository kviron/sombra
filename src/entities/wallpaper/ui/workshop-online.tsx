import {useState, type MouseEvent} from 'react';
import {ExternalLink, RefreshCw} from 'lucide-react';
import {createPortal} from 'react-dom';
import {tauri} from '@/shared/api';
import type {CatalogItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {FilterOptionsMenu} from '@/shared/ui/dropdown-menu/options-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {matchesWorkshopTransferKind, workshopBrowse, workshopKinds} from '../model/catalog';
import {type useWorkshopSearch, workshopSorts} from '../model/workshop-search';
import {WorkshopGrid, WorkshopGridSkeleton, type WorkshopColumns} from './workshop-card';
import {WorkshopEntryCard} from './workshop-entry-card';
import {WorkshopSearchDisclosure, type WorkshopToolbarSlots} from './workshop-toolbar';
import {WorkshopDownloadOverlay} from './workshop-download';
import {
 startWorkshopTransfer,
 transferActive,
 useWorkshopDownloaderStatus,
 useWorkshopTransfer
} from '../model/workshop-download';

export function WorkshopOnline({
 toolbar,
 search,
 installed,
 columns,
 onApply,
 onRemove,
 onRepair,
 applyToSelf = false,
 busyApplying,
 onRefresh,
 favorites,
 onToggleFavorite,
 steamHandoff
}: {
 toolbar?: WorkshopToolbarSlots;
 search: ReturnType<typeof useWorkshopSearch>;
 installed?: CatalogItem[];
 columns: WorkshopColumns;
 onApply: (item: CatalogItem) => void;
 onRemove?: (item: CatalogItem) => void;
 onRepair?: (item: CatalogItem) => {start: () => void; disabled: boolean} | undefined;
 applyToSelf?: boolean;
 busyApplying: boolean;
 onRefresh?: () => void;
 favorites?: ReadonlySet<string>;
 onToggleFavorite?: (id: string) => void;
 steamHandoff?: (id: string, open: () => Promise<void>) => Promise<void>;
}) {
 const {
  availability,
  supportsFilters,
  draft,
  setDraft,
  expanded,
  setExpanded,
  kind,
  sort,
  visible,
  items: listed,
  pendingFirstPage,
  pagePending,
  submit,
  selectKind,
  selectSort,
  nextPage
 } = search;
 const [steamError, setSteamError] = useState('');
 const [steamOpened, setSteamOpened] = useState(false);
 const downloader = useWorkshopDownloaderStatus();
 const transfer = useWorkshopTransfer();
 const activeTransfer = transferActive(transfer);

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
  void (steamHandoff ? steamHandoff(id, handoff) : handoff())
   .then(() => setSteamOpened(true))
   .catch(() => setSteamError('Не удалось открыть карточку Steam.'));
 }

 const showSkeleton = pendingFirstPage && listed.length === 0;
 const localTransfer = installed?.find(project => project.id === transfer?.item.id);
 const shown =
  transfer &&
  matchesWorkshopTransferKind(kind, transfer.item, localTransfer) &&
  !listed.some(item => item.id === transfer.item.id)
   ? [transfer.item, ...listed]
   : listed;
 const showSteamLink =
  (downloader !== 'checking' && downloader !== 'ready') || availability === 'off' || availability === 'error';

 const controls = (
  <>
   <div className="flex min-w-0 flex-wrap items-center gap-2">
    {supportsFilters && availability === 'ready' && (
     <>
      <div className="max-w-40 min-w-28 flex-1">
       <FilterOptionsMenu label="Тип обоев Steam" value={kind} options={workshopKinds} onValueChange={selectKind} />
      </div>
      <div className="max-w-48 min-w-36 flex-1">
       <FilterOptionsMenu label="Сортировка Steam" value={sort} options={workshopSorts} onValueChange={selectSort} />
      </div>
     </>
    )}
    {downloader === 'integrityFailed' && (
     <p role="status">Помощник Workshop не прошёл проверку. Доступно скачивание через Steam.</p>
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
  </>
 );
 return (
  <div className="grid min-w-0 gap-3">
   <WorkshopSearchDisclosure
    container={toolbar?.actions}
    open={expanded}
    onOpenChange={setExpanded}
    label="Поиск в Steam Workshop"
    placeholder="Название обоев"
    value={draft}
    applied={!!draft.trim()}
    onChange={setDraft}
    onSubmit={submit}
    submitDisabled={availability !== 'ready'}
   />

   {toolbar?.controls ? createPortal(controls, toolbar.controls) : controls}
   {pendingFirstPage && (
    <p role="status" className="sr-only">
     Загружаю каталог…
    </p>
   )}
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
    <p className="text-muted-foreground text-xs">
     {visible.cursor ? 'На загруженных страницах нет обоев. Можно смотреть дальше.' : 'Ничего не найдено.'}
    </p>
   )}
   {shown.length > 0 && (
    <WorkshopGrid columns={columns}>
     {shown.map(item => {
      const job = item.id === transfer?.item.id ? transfer : undefined;
      const match = installed?.find(project => project.id === item.id);
      return (
       <WorkshopEntryCard
        key={item.id}
        entry={{
         local: match,
         remote: {
          item,
          downloader,
          disabled: activeTransfer,
          download: () => void startWorkshopTransfer(item),
          openInSteam: event => openItem(event, item.id)
         }
        }}
        transferring={transferActive(job)}
        overlay={job && <WorkshopDownloadOverlay transfer={job} />}
        applyToSelf={applyToSelf}
        busy={busyApplying}
        onApply={onApply}
        onRemove={onRemove}
        repair={match && onRepair?.(match)}
        favorite={
         match && onToggleFavorite
          ? {selected: !!favorites?.has(match.id), toggle: () => onToggleFavorite(match.id)}
          : undefined
        }
       />
      );
     })}
    </WorkshopGrid>
   )}
   {(visible?.cursor || visible?.error) && (
    <Button
     type="button"
     variant="outline"
     size="sm"
     className="justify-self-center"
     disabled={pagePending}
     onClick={nextPage}
    >
     {visible.error ? 'Повторить' : pagePending ? 'Загружаю…' : 'Показать ещё'}
    </Button>
   )}
  </div>
 );
}
