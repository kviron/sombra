import type {ComponentProps} from 'react';
import {FilePenLine, Sticker as StickerIcon} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import type {Sticker} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Skeleton} from '@/shared/ui/skeleton';
import {StickerImage} from './sticker-image';

const shape = 'aspect-square grid min-w-0 grid-rows-[minmax(0,1fr)_auto] gap-2 p-2';

export function WorkshopPackCard({
 name,
 count,
 cover,
 draft,
 generating,
 ...props
}: Omit<ComponentProps<typeof Button>, 'children' | 'asChild'> & {
 name: string;
 count: number;
 cover?: Sticker;
 draft?: boolean;
 generating?: boolean;
}) {
 return (
  <Button
   type="button"
   className={cn(shape, 'h-auto justify-stretch text-left')}
   data-slot="workshop-pack-card"
   aria-label={name}
   aria-description={(draft ? 'Черновик набора' : 'Стикеров: ' + count) + (generating ? '. Агент работает' : '')}
   {...props}
  >
   <span
    aria-hidden="true"
    className="sticker-workshop-art relative grid min-h-0 w-full place-items-center self-stretch overflow-hidden rounded-lg"
   >
    {generating && (
     <span
      data-slot="sticker-pack-generating"
      className="bg-primary ring-background absolute top-2 right-2 z-10 size-2.5 rounded-full ring-2 motion-safe:animate-pulse"
     />
    )}
    {cover ? (
     <StickerImage className="absolute inset-2 size-auto" sticker={cover} />
    ) : draft ? (
     <FilePenLine className="text-muted-foreground" />
    ) : (
     <StickerIcon className="text-muted-foreground" />
    )}
   </span>
   <span className="flex min-w-0 items-center justify-between gap-2 text-xs">
    <span title={name} className="min-w-0 truncate font-medium">
     {name}
    </span>
    <span aria-hidden="true" className="text-muted-foreground shrink-0 tabular-nums">
     {draft ? <FilePenLine className="size-3.5" /> : count}
    </span>
   </span>
  </Button>
 );
}

export function WorkshopPackSkeletons() {
 return (
  <div className="grid w-full min-w-0 grid-cols-2 gap-2" role="status">
   <span className="sr-only">Загружаем наборы</span>
   {Array.from({length: 4}, (_, index) => (
    <div key={index} aria-hidden="true" className={cn(shape, 'border-border rounded-lg border')}>
     <Skeleton className="h-full w-full rounded-md" />
     <div className="flex h-4 items-center justify-between gap-2">
      <Skeleton className="h-3 w-2/3 rounded-sm" />
      <Skeleton className="h-3 w-4 rounded-sm" />
     </div>
    </div>
   ))}
  </div>
 );
}
