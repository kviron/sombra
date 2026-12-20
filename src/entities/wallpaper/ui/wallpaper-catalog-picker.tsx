import {useCallback, useState, type ReactNode} from 'react';
import {Images, X} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface, preventNativeTitlebarOutside} from '@/shared/ui/dialog-surface';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {WorkshopCatalog} from './workshop-catalog';

export type WallpaperCatalogState = {open: boolean; onOpenChange: (open: boolean) => void};

export function WallpaperCatalogPicker({
 scope,
 signInScope,
 group,
 disabled,
 iconOnly = false,
 beforeCatalog,
 state,
 onBusyChange,
 onShare
}: {
 scope: string;
 signInScope?: string;
 group: boolean;
 disabled: boolean;
 iconOnly?: boolean;
 beforeCatalog?: ReactNode;
 state?: WallpaperCatalogState;
 onBusyChange?: (busy: boolean) => void;
 onShare?: (file: File, signal: AbortSignal) => Promise<void>;
}) {
 const [localOpen, setLocalOpen] = useState(false);
 const open = state?.open ?? localOpen;
 const setOpen = state?.onOpenChange ?? setLocalOpen;
 const [busy, setBusy] = useState(false);

 const handleBusy = useCallback(
  (value: boolean) => {
   setBusy(value);
   onBusyChange?.(value);
  },
  [onBusyChange]
 );

 return (
  <Dialog.Root open={open} onOpenChange={value => !busy && setOpen(value)}>
   {iconOnly ? (
    <Tooltip>
     <Dialog.Trigger asChild>
      <TooltipTrigger
       render={
        <Button type="button" size="icon-sm" variant="ghost" className="glass-paper-control text-muted-foreground" />
       }
       aria-label="Открыть каталог обоев"
       disabled={disabled}
      >
       <Images aria-hidden="true" />
      </TooltipTrigger>
     </Dialog.Trigger>
     <TooltipContent>Каталог обоев</TooltipContent>
    </Tooltip>
   ) : (
    <Dialog.Trigger asChild>
     <Button type="button" size="sm" disabled={disabled}>
      <Images aria-hidden="true" />
      Выбрать фон
     </Button>
    </Dialog.Trigger>
   )}
   <Dialog.Portal>
    <DialogBackdrop className="z-[150]" />
    <DialogSurface
     data-sombra-select-portal
     onPointerDownOutside={preventNativeTitlebarOutside}
     onFocusOutside={event => event.preventDefault()}
     className="sombra-workshop-surface border-glass-line text-foreground fixed inset-0 z-[151] m-auto grid h-[48rem] w-[min(94vw,920px)] grid-rows-[auto_minmax(0,1fr)] overflow-visible rounded-xl border"
     onEscapeKeyDown={event => {
      event.preventDefault();
      if (event.target instanceof Element && event.target.closest('[data-workshop-search-field]')) return;
      event.stopPropagation();
      if (!busy) setOpen(false);
     }}
    >
     <header className="border-glass-line flex flex-wrap items-center justify-between gap-2 border-b p-3">
      <Dialog.Title className="text-sm font-semibold">Каталог обоев</Dialog.Title>
      <Dialog.Description className={onShare ? 'text-muted-foreground order-last w-full text-xs' : 'sr-only'}>
       {onShare
        ? 'Для всей группы можно поставить изображение или статичное превью.'
        : 'Выберите установленные обои или найдите новые в Steam Workshop'}
      </Dialog.Description>
      <Dialog.Close asChild>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Закрыть каталог" disabled={busy}>
        <X aria-hidden="true" />
       </Button>
      </Dialog.Close>
     </header>
     <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-b-xl">
      {beforeCatalog && <div className="shrink-0 px-3 pt-3">{beforeCatalog}</div>}
      <WorkshopCatalog
       key={JSON.stringify([scope, signInScope])}
       scope={scope}
       signInScope={signInScope}
       applyToSelf={group}
       embedded
       initiallyOpen
       onBusyChange={handleBusy}
       onShare={onShare}
      />
     </div>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
