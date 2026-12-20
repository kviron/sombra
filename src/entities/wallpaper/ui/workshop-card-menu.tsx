import type {MouseEvent} from 'react';
import {ContextMenuContent, ContextMenuItem} from '@/shared/ui/context-menu';
import type {WorkshopCardActionKind} from '../model/workshop-card-action';

export function WorkshopCardMenu({
 action,
 busy,
 onApply,
 onDownload,
 steam,
 favorite,
 remove,
 removeReason,
 repair,
 portalContainer
}: {
 action: WorkshopCardActionKind;
 busy: boolean;
 onApply?: () => void;
 onDownload?: () => void;
 steam?: {href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void};
 favorite?: {selected: boolean; toggle: () => void};
 remove?: () => void;
 removeReason?: string;
 repair?: {start: () => void; disabled: boolean};
 portalContainer: HTMLElement | null;
}) {
 if (!onApply && !onDownload && !steam && !favorite && !remove && !repair && !removeReason) return null;
 return (
  <ContextMenuContent
   portalContainer={portalContainer}
   className="pointer-events-auto z-[159]"
   aria-label="Действия с обоями"
  >
   {repair && (
    <ContextMenuItem disabled={busy || repair.disabled} onSelect={repair.start}>
     Скачать заново в Sombra
    </ContextMenuItem>
   )}
   {onDownload && action === 'download' && (
    <ContextMenuItem disabled={busy} onSelect={onDownload}>
     Скачать
    </ContextMenuItem>
   )}
   {steam && action === 'steam' && (
    <ContextMenuItem asChild>
     <a href={steam.href} target="_blank" rel="noopener noreferrer" onClick={steam.onClick}>
      Скачать через Steam
     </a>
    </ContextMenuItem>
   )}
   {onApply && (action === 'apply' || action === 'poster') && (
    <ContextMenuItem disabled={busy} onSelect={onApply}>
     {action === 'poster' ? 'Установить статичное превью' : 'Установить'}
    </ContextMenuItem>
   )}
   {favorite && (
    <ContextMenuItem onSelect={favorite.toggle}>
     {favorite.selected ? 'Убрать из избранного' : 'Добавить в избранное'}
    </ContextMenuItem>
   )}
   {removeReason && <ContextMenuItem disabled>{removeReason}</ContextMenuItem>}
   {remove && (
    <ContextMenuItem disabled={busy} className="text-destructive data-[highlighted]:text-destructive" onSelect={remove}>
     Удалить скачанную копию
    </ContextMenuItem>
   )}
  </ContextMenuContent>
 );
}
