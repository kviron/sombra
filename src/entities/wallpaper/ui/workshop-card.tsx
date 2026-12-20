import {useCallback, useState, type MouseEvent, type ReactNode} from 'react';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {Skeleton} from '@/shared/ui/skeleton';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import type {WorkshopKind} from '@/shared/types';
import {workshopKindLabels} from '../model/catalog';
import {ContextMenu, ContextMenuTrigger} from '@/shared/ui/context-menu';
import './workshop-card.css';

export type WorkshopColumns = 3 | 4;

export function WorkshopGrid({columns, children}: {columns: WorkshopColumns; children: ReactNode}) {
 return (
  <div className="@container">
   <ul
    data-workshop-grid={columns}
    className={
     'grid min-w-0 grid-cols-1 gap-2 @min-[340px]:grid-cols-2 @min-[510px]:grid-cols-3' +
     (columns === 4 ? ' @min-[680px]:grid-cols-4' : '')
    }
   >
    {children}
   </ul>
  </div>
 );
}

export function WorkshopGridSkeleton({columns}: {columns: WorkshopColumns}) {
 return (
  <div aria-hidden="true">
   <WorkshopGrid columns={columns}>
    {Array.from({length: columns * 2}, (_, index) => (
     <li key={index} className="border-glass-line overflow-hidden rounded-lg border">
      <Skeleton className="aspect-video rounded-none" />
     </li>
    ))}
   </WorkshopGrid>
  </div>
 );
}

export function WorkshopCardAction({
 label,
 tip = label,
 download,
 disabled,
 pressed,
 onClick,
 href,
 children
}: {
 label: string;
 tip?: string;
 download?: boolean;
 disabled?: boolean;
 pressed?: boolean;
 onClick?: () => void;
 href?: {url: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void};
 children: ReactNode;
}) {
 const className = download
  ? 'border-emerald-300/50 bg-emerald-800 text-white hover:bg-emerald-700 hover:text-white dark:bg-emerald-800 dark:hover:bg-emerald-700'
  : 'border-white/25 bg-black/70 text-white hover:bg-black/90 hover:text-white dark:bg-black/70 dark:hover:bg-black/90';
 const button = href ? (
  <Button asChild size="icon-sm" variant="outline" className={className}>
   <a href={href.url} target="_blank" rel="noopener noreferrer" aria-label={label} onClick={href.onClick}>
    {children}
   </a>
  </Button>
 ) : (
  <Button
   type="button"
   size="icon-sm"
   variant="outline"
   className={className}
   aria-label={label}
   aria-pressed={pressed}
   disabled={disabled}
   onClick={onClick}
  >
   {children}
  </Button>
 );
 return (
  <Tooltip>
   <TooltipTrigger render={button} disabled={disabled} />
   <TooltipContent>{tip}</TooltipContent>
  </Tooltip>
 );
}

export function WorkshopCard({
 title,
 kind,
 preview,
 extra,
 onApply,
 busyApplying,
 overlay,
 footerMeta,
 menu,
 children
}: {
 title: string;
 kind?: WorkshopKind;
 preview: ReactNode;
 extra?: ReactNode;
 onApply?: () => void;
 busyApplying?: boolean;
 overlay?: ReactNode;
 footerMeta?: ReactNode;
 menu?: (container: HTMLElement | null) => ReactNode;
 children: ReactNode;
}) {
 const [portal, setPortal] = useState<HTMLElement | null>(null);
 const capturePortal = useCallback((element: HTMLLIElement | null) => {
  setPortal(element?.closest<HTMLElement>('[data-sombra-select-portal]') ?? null);
 }, []);
 const previewSurface = (
  <div className="workshop-card relative aspect-video">
   <div className="workshop-card-preview absolute inset-0">{preview}</div>
   {overlay}
   {onApply && (
    <Button
     type="button"
     variant="ghost"
     className="workshop-card-apply absolute inset-0 z-[1] size-full rounded-none"
     aria-label={'Установить: ' + title}
     disabled={busyApplying}
     onClick={onApply}
    />
   )}
   <Badge
    title="Тип проекта; предпросмотр может быть анимированным"
    className="pointer-events-none absolute top-1.5 left-1.5 z-10 border-white/25 bg-black/70 text-white"
   >
    {kind ? workshopKindLabels[kind] : 'Не указан'}
   </Badge>
   {extra && (
    <div className="workshop-card-actions workshop-card-extra absolute top-1.5 right-1.5 z-10 flex gap-1">{extra}</div>
   )}
   <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex min-w-0 items-end gap-1.5 bg-linear-to-t from-black/90 via-black/55 to-transparent px-1.5 pt-5 pb-1.5">
    <p className="min-w-0 flex-1 truncate pb-0.5 text-xs font-medium text-white" title={title}>
     {title}
    </p>
    {footerMeta}
    <div className="workshop-card-actions pointer-events-auto flex shrink-0 items-center gap-1">{children}</div>
   </div>
  </div>
 );
 const card = (
  <li
   ref={menu ? capturePortal : undefined}
   className="border-glass-line bg-glass-content min-w-0 self-start overflow-hidden rounded-lg border"
   onKeyDown={
    menu
     ? event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        event.currentTarget.dispatchEvent(
         new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: bounds.left + 8,
          clientY: bounds.bottom - 8
         })
        );
       }
     : undefined
   }
  >
   {previewSurface}
  </li>
 );
 return menu ? (
  <ContextMenu modal={false}>
   <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
   {menu(portal)}
  </ContextMenu>
 ) : (
  card
 );
}
