import {FilePenLine, Save} from 'lucide-react';
import {useRef, useState} from 'react';
import {Button} from '@/shared/ui/button';
import type {PackStickerDraft} from '../model/sticker-draft-store';

export function StickerDraftCard({
 draft,
 onSave
}: {
 draft: PackStickerDraft;
 onSave: (draft: PackStickerDraft) => Promise<void>;
}) {
 const pending = useRef(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 async function save() {
  if (pending.current) return;
  pending.current = true;
  setBusy(true);
  setError('');
  try {
   await onSave(draft);
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Не удалось сохранить стикер.');
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }
 return (
  <article
   className="bg-muted dark:bg-card border-border relative grid min-w-0 content-start justify-items-center gap-1 rounded-lg border p-2 text-center"
   data-slot="sticker-draft-card"
  >
   <span
    className="bg-background/90 text-muted-foreground absolute top-2 left-2 grid size-6 place-items-center rounded-md"
    title="Черновик"
   >
    <FilePenLine className="size-3.5" aria-hidden />
    <span className="sr-only">Черновик</span>
   </span>
   <img src={draft.image} alt="" className="aspect-square w-full max-w-44 object-contain" />
   <p className="w-full truncate text-xs font-medium" title={draft.name}>
    {draft.name}
   </p>
   <Button
    type="button"
    variant="secondary"
    size="xs"
    className="max-w-full"
    aria-label={'Сохранить «' + draft.name + '»'}
    isLoading={busy}
    onClick={() => void save()}
   >
    <Save data-icon="inline-start" /> <span className="min-w-0 truncate">Сохранить</span>
   </Button>
   {error && (
    <p role="alert" className="text-destructive text-xs wrap-anywhere">
     {error}
    </p>
   )}
  </article>
 );
}
