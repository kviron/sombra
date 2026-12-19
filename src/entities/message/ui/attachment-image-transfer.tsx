import type {AttachmentProgress} from '@/shared/lib/attachment-transfer';
import {MediaTransferIndicator} from '@/shared/ui/media-transfer-indicator';

/** Presentational only: output byte counts and the image-scoped cancellation callback. */
export function AttachmentImageTransfer({progress, onCancel}: {progress: AttachmentProgress; onCancel: () => void}) {
 const {received, total} = progress;
 const percent = total && received >= 0 && received <= total ? Math.floor((100 * received) / total) : undefined;
 return (
  <div
   className="pointer-events-none absolute inset-0 z-2 grid place-items-center"
   data-slot="attachment-image-transfer"
  >
   <MediaTransferIndicator
    label="Загрузка изображения"
    percent={percent}
    cancel={{label: 'Отменить загрузку изображения', onClick: onCancel}}
   />
  </div>
 );
}
