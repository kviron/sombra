import type {MouseEvent, ReactNode} from 'react';
import {Check, Download, Image} from 'lucide-react';
import type {CatalogItem, SteamWorkshopItem, WorkshopDownloaderStatus} from '@/shared/types';
import {workshopDownloadTip, workshopItem, workshopKind, workshopSize} from '../model/catalog';
import {workshopCardAction, workshopMediaRestriction} from '../model/workshop-card-action';
import {WorkshopCard, WorkshopCardAction} from './workshop-card';
import {LocalWorkshopPreview, WorkshopPreview} from './workshop-preview';
import {WorkshopCardMenu} from './workshop-card-menu';

type Remote = {
 item: SteamWorkshopItem;
 downloader: WorkshopDownloaderStatus | 'checking';
 download: () => void;
 openInSteam: (event: MouseEvent<HTMLAnchorElement>) => void;
 disabled: boolean;
};

type Entry = {local: CatalogItem; remote?: Remote} | {local?: CatalogItem; remote: Remote};

export function WorkshopEntryCard({
 entry,
 localConfirmed = true,
 transferring,
 overlay,
 applyToSelf,
 busy,
 onApply,
 extra,
 secondary,
 favorite,
 onRemove,
 repair
}: {
 entry: Entry;
 localConfirmed?: boolean;
 transferring?: boolean;
 overlay?: ReactNode;
 applyToSelf: boolean;
 busy: boolean;
 onApply: (item: CatalogItem, poster?: boolean) => void;
 extra?: ReactNode;
 secondary?: ReactNode;
 favorite?: {selected: boolean; toggle: () => void};
 onRemove?: (item: CatalogItem) => void;
 repair?: {start: () => void; disabled: boolean};
}) {
 const {local, remote} = entry;
 const title = local?.title ?? remote?.item.title ?? '';
 const action = workshopCardAction({local, transferring, awaitingRetry: !!overlay, downloader: remote?.downloader});
 const apply =
  localConfirmed && local && (action === 'apply' || action === 'poster') ? () => onApply(local) : undefined;
 const direct = action === 'download' ? remote?.download : undefined;
 const steam =
  action === 'steam' && remote ? {href: workshopItem(remote.item.id), onClick: remote.openInSteam} : undefined;
 const remove = localConfirmed && local?.managed && onRemove && !transferring ? () => onRemove(local) : undefined;
 const removeReason =
  localConfirmed && local && !local.managed && onRemove
   ? local.legacy
     ? 'Старая копия: Sombra не может удалить её файлы'
     : 'Внешняя копия: удалить можно в папке источника'
   : undefined;
 const repairAction = localConfirmed && local?.retryDownload && !transferring && !overlay ? repair : undefined;
 const menu =
  apply || direct || steam || favorite || remove || removeReason || repairAction
   ? (portal: HTMLElement | null) => (
      <WorkshopCardMenu
       action={action}
       busy={busy || (action === 'download' && !!remote?.disabled)}
       onApply={apply}
       onDownload={direct}
       steam={steam}
       favorite={favorite}
       remove={remove}
       removeReason={removeReason}
       repair={repairAction}
       portalContainer={portal}
      />
     )
   : undefined;
 const applyLabel =
  action === 'poster' ? 'Установить статичное превью' : applyToSelf ? 'Установить для себя' : 'Установить фон';
 const downloadSize =
  action === 'download' || action === 'steam' ? workshopSize(remote?.item.publishedFileBytes) : undefined;
 const mediaReason = local && workshopMediaRestriction(local);
 const applyTip = action === 'poster' && mediaReason ? applyLabel + ' · ' + mediaReason : applyLabel;

 return (
  <WorkshopCard
   title={title}
   kind={workshopKind(
    local?.kind ?? remote?.item.kind ?? undefined,
    local?.tags ?? remote?.item.tags ?? [],
    local?.importKind
   )}
   onApply={action === 'apply' ? apply : undefined}
   busyApplying={busy}
   extra={extra}
   menu={menu}
   preview={
    local && localConfirmed ? (
     <LocalWorkshopPreview item={local} fallback={remote?.item.previewUrl} />
    ) : (
     <WorkshopPreview src={remote?.item.previewUrl} title={title} />
    )
   }
   overlay={overlay}
   footerMeta={
    downloadSize && (
     <span
      data-slot="workshop-published-size"
      className="shrink-0 self-end pb-0.5 text-[0.6875rem] whitespace-nowrap text-white/85 tabular-nums"
     >
      <span className="sr-only">Размер файла Workshop: </span>
      {downloadSize}
     </span>
    )
   }
  >
   {repairAction && (
    <WorkshopCardAction
     label="Скачать заново в Sombra"
     tip="Скачать новую копию, не трогая старую"
     download
     disabled={busy || repairAction.disabled}
     onClick={repairAction.start}
    >
     <Download aria-hidden />
    </WorkshopCardAction>
   )}
   {apply && (
    <WorkshopCardAction label={applyLabel} tip={applyTip} disabled={busy} onClick={apply}>
     <Check aria-hidden />
    </WorkshopCardAction>
   )}
   {local?.importKind === 'web' && local.previewMime && action === 'apply' && (
    <WorkshopCardAction label="Установить статичное превью" disabled={busy} onClick={() => onApply(local, true)}>
     <Image aria-hidden />
    </WorkshopCardAction>
   )}
   {action === 'unavailable' && (
    <span className="text-xs text-white" title="Sombra не поддерживает этот формат или размер">
     Нет фона
    </span>
   )}
   {remote && action === 'download' && (
    <WorkshopCardAction
     label={'Скачать: ' + title}
     tip={workshopDownloadTip('Скачать в Sombra', remote.item.publishedFileBytes)}
     download
     disabled={remote.disabled}
     onClick={remote.download}
    >
     <Download aria-hidden />
    </WorkshopCardAction>
   )}
   {remote && action === 'steam' && (
    <WorkshopCardAction
     label="Скачать через Steam"
     tip={workshopDownloadTip('Скачать через Steam: откроется страница подписки', remote.item.publishedFileBytes)}
     download
     href={{url: workshopItem(remote.item.id), onClick: remote.openInSteam}}
    >
     <Download aria-hidden />
    </WorkshopCardAction>
   )}
   {secondary}
  </WorkshopCard>
 );
}
