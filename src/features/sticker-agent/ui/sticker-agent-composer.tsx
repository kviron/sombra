import {AttachmentPrimitive, ComposerPrimitive, MessagePrimitive, useAuiState} from '@assistant-ui/react';
import {ArrowUp, ImagePlus, Square, Sticker, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {ComposerCommandMenu} from '@/shared/ui/elements-composer';
import {stickerAttachmentType} from '../model/sticker-agent-runtime';
import {directStickerCommands, directStickerPrompt} from '@/entities/sticker';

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
   {attachment.type === stickerAttachmentType && (
    <span className="flex size-full flex-col items-center justify-center gap-1 p-1 text-xs" title={attachment.name}>
     <Sticker className="size-4" aria-hidden />
     <span className="max-w-full truncate">{attachment.name}</span>
    </span>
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

export function StickerAgentComposer({
 running,
 canStop,
 busy,
 directEnabled
}: {
 running: boolean;
 canStop: boolean;
 busy: boolean;
 directEnabled: boolean;
}) {
 const count = useAuiState(state => state.composer.attachments.length);
 const text = useAuiState(state => state.composer.text);
 const direct = directStickerPrompt(text);
 const canSend = !!text.trim() && (direct === undefined || (directEnabled && !!direct));
 return (
  <ComposerPrimitive.TriggerPopoverRoot>
   <ComposerPrimitive.Root
    className="border-border bg-card focus-within:border-ring relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-1 rounded-2xl border p-2 shadow-xs"
    onSubmit={event => {
     if (!canSend) event.preventDefault();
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
     <ComposerPrimitive.Send asChild disabled={!canSend || busy || running}>
      <Button type="button" size="icon" className="rounded-full" aria-label="Отправить сообщение">
       <ArrowUp />
      </Button>
     </ComposerPrimitive.Send>
    )}
    {directEnabled && (
     <ComposerCommandMenu commands={directStickerCommands} label="Команды генерации" enabled={!busy && !running} />
    )}
   </ComposerPrimitive.Root>
  </ComposerPrimitive.TriggerPopoverRoot>
 );
}
