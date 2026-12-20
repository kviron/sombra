import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {useRef, type ReactNode} from 'react';
import {Dialog} from 'radix-ui';
import {Plus, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Tabs} from '@/shared/ui/tabs';

export function StickerPackWorkspace({
 title,
 packs,
 selected,
 busy,
 onSelect,
 onAdd,
 onClose,
 restoreFocus,
 tabs,
 children
}: {
 title: string;
 packs: {id: string; name: string}[];
 selected?: string | null;
 busy?: boolean;
 onSelect: (id: string) => void;
 onAdd: () => void;
 onClose: () => void;
 restoreFocus: () => void;
 tabs?: {key: string; defaultValue: string; list: ReactNode};
 children: ReactNode;
}) {
 const nav = useRef<HTMLElement>(null);
 const layout = (
  <>
   <header className="col-span-full flex items-center gap-2 border-b px-3 sm:gap-4 sm:px-4">
    <Dialog.Title className="min-w-0 text-sm leading-tight font-semibold">{title}</Dialog.Title>
    {tabs?.list}
    <Dialog.Close asChild>
     <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      className="ml-auto shrink-0"
      aria-label="Закрыть"
      disabled={busy}
     >
      <X />
     </Button>
    </Dialog.Close>
   </header>
   <nav
    ref={nav}
    aria-label="Стикерпаки"
    className="sticker-pack-navigation bg-sidebar/60 flex min-h-0 min-w-0 flex-col gap-1 overflow-y-auto overscroll-contain border-r p-3"
   >
    <Button
     type="button"
     variant={selected === null ? 'secondary' : 'outline'}
     aria-current={selected === null ? 'page' : undefined}
     className="mb-2 shrink-0 justify-start"
     disabled={busy}
     onClick={onAdd}
    >
     <Plus /> Добавить стикерпак
    </Button>
    {packs.map(pack => (
     <Button
      key={pack.id}
      type="button"
      variant={pack.id === selected ? 'secondary' : 'ghost'}
      aria-current={pack.id === selected ? 'page' : undefined}
      className="min-w-0 shrink-0 justify-start"
      disabled={busy}
      onClick={() => onSelect(pack.id)}
     >
      <span className="truncate">{pack.name}</span>
     </Button>
    ))}
   </nav>
   <div className="sticker-pack-workspace-body min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
    {children}
   </div>
  </>
 );

 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !busy) onClose();
   }}
  >
   <Dialog.Portal>
    <DialogBackdrop className="fixed inset-0 z-[1040]" />
    <DialogSurface
     data-sticker-settings-dialog
     aria-describedby={undefined}
     className="sticker-pack-workspace bg-background text-foreground fixed top-1/2 left-1/2 z-[1041] flex -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl border shadow-lg outline-none"
     onOpenAutoFocus={event => {
      const current = nav.current?.querySelector<HTMLButtonElement>('[aria-current="page"]');
      if (current) {
       event.preventDefault();
       current.focus();
      }
     }}
     onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
     }}
     onEscapeKeyDown={event => {
      if (busy) event.preventDefault();
     }}
     onInteractOutside={event => {
      if (busy) event.preventDefault();
     }}
    >
     {tabs ? (
      <Tabs key={tabs.key} defaultValue={tabs.defaultValue} className="sticker-pack-workspace-layout">
       {layout}
      </Tabs>
     ) : (
      <div className="sticker-pack-workspace-layout">{layout}</div>
     )}
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
