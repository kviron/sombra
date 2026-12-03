import {AttachmentPrimitive, ComposerPrimitive, MessagePrimitive, useAuiState} from '@assistant-ui/react';
import {ArrowUp, ImagePlus, Square, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';

function ReferenceAttachment({removable = false}: {removable?: boolean}) {
 const attachment = useAuiState(state => state.attachment);
 const image = attachment.content?.find(part => part.type === 'image');
 return (
  <AttachmentPrimitive.Root className="border-border relative size-16 shrink-0 rounded-lg border sm:size-18">
   {image && (
    <img
     src={image.image}
     alt={attachment.name}
     className="size-full rounded-lg object-contain"
     title={attachment.name}
    />
   )}
   {removable && (
    <AttachmentPrimitive.Remove asChild>
     <Button
      type="button"
      variant="secondary"
      size="icon-xs"
      className="absolute -top-1 -right-1"
      aria-label={`Удалить референс ${attachment.name}`}
     >
      <X />
     </Button>
    </AttachmentPrimitive.Remove>
   )}
  </AttachmentPrimitive.Root>
 );
}

function ComposerAttachment() {
 return <ReferenceAttachment removable />;
}

export function SentStickerReferences() {
 return (
  <div className="flex flex-wrap justify-end gap-2 empty:hidden">
   <MessagePrimitive.Attachments components={{Attachment: ReferenceAttachment}} />
  </div>
 );
}

export function StickerAgentComposer({running, canStop, busy}: {running: boolean; canStop: boolean; busy: boolean}) {
 const count = useAuiState(state => state.composer.attachments.length);
 const hasText = useAuiState(state => !!state.composer.text.trim());
 return (
  <ComposerPrimitive.Root
   className="border-border bg-background focus-within:border-ring grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-1 rounded-2xl border p-2"
   onSubmit={event => {
    if (!hasText) event.preventDefault();
   }}
  >
   {count > 0 && (
    <div className="col-span-full flex flex-wrap gap-2 px-1 pt-1 pb-2">
     <ComposerPrimitive.Attachments components={{Attachment: ComposerAttachment}} />
    </div>
   )}
   <ComposerPrimitive.AddAttachment asChild disabled={busy || running || count >= 3}>
    <Button type="button" size="icon" variant="ghost" aria-label="Приложить изображения">
     <ImagePlus />
    </Button>
   </ComposerPrimitive.AddAttachment>
   <ComposerPrimitive.Input
    className="text-foreground placeholder:text-muted-foreground max-h-36 min-h-8 w-full resize-none bg-transparent px-1 py-1.5 text-sm outline-none"
    placeholder="Что изменить в персонаже или стиле?"
    aria-label="Сообщение стикер-агенту"
    maxLength={2000}
    maxRows={6}
    cancelOnEscape={false}
    addAttachmentOnPaste={!running && !busy}
   />
   {running && canStop ? (
    <ComposerPrimitive.Cancel asChild disabled={busy}>
     <Button type="button" size="icon" className="rounded-full" aria-label="Остановить запрос">
      <Square className="size-3 fill-current" />
     </Button>
    </ComposerPrimitive.Cancel>
   ) : (
    <ComposerPrimitive.Send asChild disabled={!hasText || busy || running}>
     <Button type="button" size="icon" className="rounded-full" aria-label="Отправить сообщение">
      <ArrowUp />
     </Button>
    </ComposerPrimitive.Send>
   )}
  </ComposerPrimitive.Root>
 );
}
