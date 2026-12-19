import {Image, Maximize2, X} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';

export function WorkshopPreview({src, title}: {src?: string | null; title: string}) {
 const box = 'bg-muted/50 text-muted-foreground grid aspect-video w-full place-items-center overflow-hidden rounded-md';

 if (!src)
  return (
   <div className={box}>
    <Image className="size-5" aria-hidden />
   </div>
  );

 return (
  <Dialog.Root>
   <Dialog.Trigger
    type="button"
    aria-label={'Посмотреть обои: ' + title}
    className={box + ' group focus-visible:outline-ring relative cursor-zoom-in focus-visible:outline-2'}
   >
    <img
     alt=""
     src={src}
     loading="lazy"
     referrerPolicy="no-referrer"
     className="size-full object-cover"
     draggable={false}
    />
    <span className="bg-background/80 text-foreground group-hover:bg-background absolute right-2 bottom-2 rounded-md p-1.5">
     <Maximize2 className="size-3.5" aria-hidden />
    </span>
   </Dialog.Trigger>
   <Dialog.Portal>
    <DialogBackdrop className="z-[160]" />
    <DialogSurface className="border-glass-line text-foreground fixed top-1/2 left-1/2 z-[161] grid w-[min(94vw,840px)] -translate-1/2 gap-3 rounded-xl border p-3">
     <div className="flex items-center justify-between gap-2">
      <Dialog.Title className="min-w-0 text-sm font-semibold break-words">{title}</Dialog.Title>
      <Dialog.Close asChild>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Закрыть превью">
        <X />
       </Button>
      </Dialog.Close>
     </div>
     <Dialog.Description className="sr-only">Предпросмотр изображения обоев</Dialog.Description>
     <img
      alt=""
      src={src}
      referrerPolicy="no-referrer"
      className="max-h-[72dvh] w-full rounded-md object-contain"
      draggable={false}
     />
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
