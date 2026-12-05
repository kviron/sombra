import {useRef, useState, type ReactNode} from 'react';
import {Upload} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import {Button} from '@/shared/ui/button';

export function WorkshopPackImport({
 busy,
 onFiles,
 feedback
}: {
 busy: boolean;
 onFiles: (files: File[]) => void;
 feedback: ReactNode;
}) {
 const picker = useRef<HTMLInputElement>(null);
 const depth = useRef(0);
 const [dragging, setDragging] = useState(false);

 function importFiles(files: File[]) {
  if (files.length && !busy) onFiles(files);
 }

 return (
  <section
   aria-label="Импорт стикерпака"
   aria-busy={busy || undefined}
   className={cn(
    'border-border bg-card/40 mx-auto my-auto flex min-h-64 w-full max-w-lg flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-6 text-center transition-colors',
    dragging && !busy && 'border-primary bg-primary/10'
   )}
   onDragEnter={event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    depth.current++;
    setDragging(true);
   }}
   onDragOver={event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
   }}
   onDragLeave={() => {
    depth.current = Math.max(0, depth.current - 1);
    if (!depth.current) setDragging(false);
   }}
   onDrop={event => {
    event.preventDefault();
    depth.current = 0;
    setDragging(false);
    importFiles(Array.from(event.dataTransfer.files));
   }}
  >
   <input
    ref={picker}
    type="file"
    accept=".zip,image/png,image/webp"
    multiple
    disabled={busy}
    hidden
    onChange={event => {
     const files = Array.from(event.currentTarget.files ?? []);
     event.currentTarget.value = '';
     importFiles(files);
    }}
   />
   <Upload aria-hidden="true" className="text-muted-foreground size-8" />
   <p className="text-muted-foreground text-sm">Перетащите сюда ZIP-архив или изображения PNG и WebP</p>
   <Button type="button" isLoading={busy} onClick={() => picker.current?.click()}>
    Импортировать набор
   </Button>
   {feedback}
  </section>
 );
}
