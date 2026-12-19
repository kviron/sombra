import {X} from 'lucide-react';
import type {AttachmentProgress} from '@/shared/lib/attachment-transfer';
import {cn} from '@/shared/lib';
import {Button} from '@/shared/ui/button';
import {TooltipLabel} from '@/shared/ui/tooltip';

/** Presentational only: output byte counts and the image-scoped cancellation callback. */
export function AttachmentImageTransfer({progress, onCancel}: {progress: AttachmentProgress; onCancel: () => void}) {
 const {received, total} = progress;
 const percent = total && received >= 0 && received <= total ? Math.floor((100 * received) / total) : undefined;
 const cancelLabel = 'Отменить загрузку изображения';
 return (
  <div
   className="pointer-events-none absolute inset-0 z-2 grid place-items-center"
   data-slot="attachment-image-transfer"
  >
   <div className="pointer-events-auto relative grid size-11 place-items-center">
    <TooltipLabel content={cancelLabel}>
     <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={cancelLabel}
      className="size-11 cursor-pointer rounded-full bg-black/80 text-white hover:bg-black hover:text-white focus-visible:ring-white"
      onClick={event => {
       event.stopPropagation();
       onCancel();
      }}
     >
      <X aria-hidden="true" size={17} />
     </Button>
    </TooltipLabel>
    <div
     className="pointer-events-none absolute inset-0 text-white"
     role="progressbar"
     aria-label="Загрузка изображения"
     aria-valuenow={percent}
    >
     <svg
      aria-hidden="true"
      viewBox="0 0 44 44"
      className={cn(
       'size-full -rotate-90 fill-none stroke-current',
       percent === undefined && 'motion-safe:animate-spin'
      )}
     >
      <circle cx="22" cy="22" r="18" strokeWidth="2" opacity=".34" />
      <circle
       cx="22"
       cy="22"
       r="18"
       strokeWidth="2"
       pathLength="100"
       strokeDasharray={percent === undefined ? '27 100' : `${percent} 100`}
       strokeLinecap={percent === 0 ? undefined : 'round'}
      />
     </svg>
    </div>
   </div>
  </div>
 );
}
