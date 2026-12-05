'use client';

import {ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, ImageOffIcon} from 'lucide-react';
import {useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode} from 'react';
import {Dialog} from 'radix-ui';
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {cn} from '@/shared/lib/utils';
import {safeHref} from './href';
import {clamp} from './range';
import {field, ghostButton, mono} from './surfaces';

export interface GalleryImage {
 id: string;
 src: string;
 alt: string;
 caption?: string | undefined;
 source?: {label?: string | undefined; url?: string | undefined} | undefined;
}

export interface ImageGalleryProps extends Omit<ComponentProps<'div'>, 'children'> {
 images: readonly GalleryImage[];
 maxVisible?: number | undefined;
 renderCardFooter?: (image: GalleryImage) => ReactNode;
 onOpen?: ((id: string) => void) | undefined;
}

const keyForImage = (image: GalleryImage) => `${image.id}\u0000${image.src}`;

export function ImageGallery({
 images,
 maxVisible = 6,
 onOpen,
 renderCardFooter,
 className,
 ...props
}: ImageGalleryProps) {
 const [activeId, setActiveId] = useState<string | null>(null);
 const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
 const triggerRef = useRef<HTMLButtonElement | null>(null);
 const previousRef = useRef<HTMLButtonElement | null>(null);
 const nextRef = useRef<HTMLButtonElement | null>(null);
 const index = images.findIndex(image => image.id === activeId);
 if (activeId !== null && index === -1) setActiveId(null);
 const activeImage = index === -1 ? undefined : images[index];
 const sourceHref = safeHref(activeImage?.source?.url);
 const visibleCount = Math.floor(clamp(maxVisible, 1, images.length));
 const visibleImages = images.slice(0, visibleCount);

 const close = useCallback(() => {
  setActiveId(null);
  triggerRef.current?.focus();
 }, []);

 const focusDialog = useCallback((node: HTMLDivElement | null) => {
  node?.closest<HTMLElement>('[role="dialog"]')?.focus();
 }, []);

 const show = useCallback(
  (nextIndex: number) => {
   const image = images[nextIndex];
   if (!image) return;
   const focused = document.activeElement;
   if (nextIndex === 0 && focused === previousRef.current) {
    nextRef.current?.focus();
   } else if (nextIndex === images.length - 1 && focused === nextRef.current) {
    previousRef.current?.focus();
   }
   setActiveId(image.id);
  },
  [images]
 );

 useEffect(() => {
  if (activeImage === undefined) return;

  const onKeyDown = (event: KeyboardEvent) => {
   if (event.key === 'ArrowLeft' && index > 0) {
    event.preventDefault();
    show(index - 1);
   } else if (event.key === 'ArrowRight' && index < images.length - 1) {
    event.preventDefault();
    show(index + 1);
   }
  };
  // The dialog stops keydown propagation, so only a capture listener sees the arrows.
  document.addEventListener('keydown', onKeyDown, true);

  return () => document.removeEventListener('keydown', onKeyDown, true);
 }, [activeImage, images.length, index, show]);

 const open = (nextIndex: number, trigger: HTMLButtonElement) => {
  const image = images[nextIndex];
  if (!image) return;
  triggerRef.current = trigger;
  setActiveId(image.id);
  onOpen?.(image.id);
 };

 const markFailed = (image: GalleryImage) => {
  const key = keyForImage(image);
  setFailedImages(current => (current.has(key) ? current : new Set(current).add(key)));
 };

 if (images.length === 0) return null;

 return (
  <div data-slot="image-gallery" className={cn('@container w-full max-w-md', className)} {...props}>
   <div className="grid grid-cols-2 gap-2 @sm:grid-cols-3">
    {visibleImages.map((image, imageIndex) => {
     const failed = failedImages.has(keyForImage(image));
     const overflow = imageIndex === visibleCount - 1 && images.length > visibleCount;

     return (
      <div key={image.id} className="bg-card border-border flex min-w-0 flex-col overflow-hidden rounded-xl border">
       <button
        type="button"
        aria-label={`Открыть стикер: ${image.alt}`}
        onClick={event => open(imageIndex, event.currentTarget)}
        className={cn(
         field,
         'focus-visible:ring-foreground/30 relative aspect-square w-full overflow-hidden transition-[transform,background-color] duration-150 outline-none hover:scale-[1.01] focus-visible:ring-1 active:scale-[0.98] motion-reduce:transition-none'
        )}
       >
        {failed ? (
         <span className="text-muted-foreground flex size-full items-center justify-center">
          <ImageOffIcon aria-hidden className="size-6" />
         </span>
        ) : (
         // A picture wrapper marks a deliberate native img for the Next.js lint, because
         // next/image needs per-host config for runtime URLs and only exists in Next.js.
         <picture className="contents">
          <img
           src={image.src}
           alt={image.alt}
           loading="lazy"
           className="size-full object-contain p-2"
           onError={() => markFailed(image)}
          />
         </picture>
        )}
        {overflow ? (
         <span className="bg-foreground/65 text-background absolute inset-0 flex items-center justify-center text-lg font-medium">
          +{images.length - visibleCount}
         </span>
        ) : null}
       </button>
       {renderCardFooter?.(image)}
      </div>
     );
    })}
   </div>
   {activeImage ? (
    <Dialog.Root
     open
     onOpenChange={(nextOpen: boolean) => {
      if (!nextOpen) close();
     }}
    >
     <Dialog.Portal>
      <DialogBackdrop />
      <DialogSurface
       aria-describedby={undefined}
       className="border-border fixed inset-0 z-[111] m-auto grid h-fit max-h-[calc(100dvh-2rem)] w-[min(56rem,calc(100vw-2rem))] gap-3 overflow-auto rounded-2xl border p-3 shadow-xl"
      >
       <Dialog.Title className="sr-only">
        Стикер {index + 1} из {images.length}
       </Dialog.Title>
       <div ref={focusDialog} className="flex min-h-0 items-center justify-center px-10">
        {failedImages.has(keyForImage(activeImage)) ? (
         <div className="text-muted-foreground flex h-[min(75vh,32rem)] w-full items-center justify-center">
          <ImageOffIcon aria-hidden className="size-8" />
         </div>
        ) : (
         <picture className="contents">
          <img
           src={activeImage.src}
           alt={activeImage.alt}
           className="max-h-[75vh] max-w-full object-contain"
           onError={() => markFailed(activeImage)}
          />
         </picture>
        )}
       </div>
       <div className="flex min-w-0 items-center gap-2">
        <button
         ref={previousRef}
         type="button"
         aria-label="Предыдущий стикер"
         disabled={index === 0}
         onClick={() => show(index - 1)}
         className={cn(ghostButton, 'size-8 shrink-0 disabled:pointer-events-none disabled:opacity-30')}
        >
         <ChevronLeftIcon aria-hidden className="size-4" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
         {activeImage.caption ? <p className="text-foreground/75 truncate">{activeImage.caption}</p> : null}
         {activeImage.source?.label ? (
          sourceHref ? (
           <a
            href={sourceHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground/80 flex min-w-0 items-center gap-1 truncate transition-colors"
           >
            <span className="truncate">{activeImage.source.label}</span>
            <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
            <span className="sr-only">(opens in a new tab)</span>
           </a>
          ) : (
           <span className="text-muted-foreground truncate">{activeImage.source.label}</span>
          )
         ) : null}
        </div>
        <span className={cn(mono, 'text-muted-foreground shrink-0')}>
         {index + 1} / {images.length}
        </span>
        <button
         ref={nextRef}
         type="button"
         aria-label="Следующий стикер"
         disabled={index === images.length - 1}
         onClick={() => show(index + 1)}
         className={cn(ghostButton, 'size-8 shrink-0 disabled:pointer-events-none disabled:opacity-30')}
        >
         <ChevronRightIcon aria-hidden className="size-4" />
        </button>
       </div>
       <Dialog.Close asChild>
        <Button size="sm" variant="outline" className="justify-self-end">
         Закрыть
        </Button>
       </Dialog.Close>
      </DialogSurface>
     </Dialog.Portal>
    </Dialog.Root>
   ) : null}
  </div>
 );
}
