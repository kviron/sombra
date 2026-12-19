import type {MouseEvent} from 'react';
import {ContextMenuContent, ContextMenuItem} from '@/shared/ui/context-menu';
import type {WorkshopCardActionKind} from '../model/workshop-card-action';

export function WorkshopCardMenu({
 action, busy, onApply, onDownload, steam, favorite
}: {
 action: WorkshopCardActionKind;
 busy: boolean;
 onApply?: () => void;
 onDownload?: () => void;
 steam?: {href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void};
 favorite?: {selected: boolean; toggle: () => void};
}) {
 if (!onApply && !onDownload && !steam && !favorite) return null;
 return (
  <ContextMenuContent className="z-[159]" aria-label="Действия с обоями">
   {onDownload && action === 'download' && (
    <ContextMenuItem disabled={busy} onSelect={onDownload}>Скачать</ContextMenuItem>
   )}
   {steam && action === 'steam' && (
    <ContextMenuItem asChild>
     <a href={steam.href} target="_blank" rel="noopener noreferrer" onClick={steam.onClick}>Скачать через Steam</a>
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
  </ContextMenuContent>
 );
}
