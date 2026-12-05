import type {ReactNode} from 'react';
import {FileUp, Files} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import {useAttachmentDropZone} from './use-attachment-drop-zone';

/** Используются только выданные браузером File: произвольные пути файловой системы не открываются. */
export function AttachmentDropZone({
 channel,
 disabled = false,
 className,
 label = 'Перетащите файлы сюда',
 details,
 onFiles,
 children
}: {
 channel?: string;
 disabled?: boolean;
 className?: string;
 label?: string;
 details?: string;
 onFiles: (files: File[]) => void;
 children: ReactNode;
}) {
 const model = useAttachmentDropZone({channel, disabled, onFiles});
 const {handlers} = model;

 return (
  <section
   className={cn('relative isolate', className)}
   onDragEnter={handlers.enter}
   onDragOver={handlers.over}
   onDragLeave={handlers.leave}
   onDrop={handlers.drop}
   data-file-drag={model.overlay || undefined}
  >
   {children}
   {model.overlay && (
    <div
     className="border-border bg-card pointer-events-none absolute inset-0 z-[45] grid place-items-center rounded-[10px] border-2 border-dashed p-6 backdrop-blur-[7px] max-[760px]:p-4"
     role="status"
     aria-live="polite"
    >
     <div className="text-foreground max-w-[480px] text-center">
      <span className="text-primary relative mb-6 inline-grid">
       <Files size={44} />
       <FileUp
        className="border-border bg-card absolute -right-3 -bottom-2 box-content rounded-[8px] border p-1"
        size={28}
       />
      </span>
      <strong className="block text-[22px] leading-[1.35] font-semibold max-[760px]:text-[18px]">{label}</strong>
      {details && <p className="text-foreground mt-3 text-sm">{details}</p>}
      <small className="text-muted-foreground block text-[13px] leading-[1.6]">
       Файлы добавятся в черновик сообщения.
      </small>
     </div>
    </div>
   )}
  </section>
 );
}
