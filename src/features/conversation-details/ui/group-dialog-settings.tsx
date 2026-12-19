import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {useRef, useState} from 'react';
import {Dialog, Popover} from 'radix-ui';
import {Smile, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {EmojiPicker} from '@/shared/ui/emoji-picker';
import {AvatarEdit} from '@/shared/ui/avatar-edit';
import type {ConversationInfoModel} from '../model/use-conversation-info';

export function GroupDialogSettings({
 model,
 onClose,
 restoreFocus
}: {
 model: ConversationInfoModel;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 const {name, image, description, busy, error, actions} = model;
 const nameInput = useRef<HTMLInputElement>(null);
 const [avatarEditing, setAvatarEditing] = useState(false);
 const locked = busy || avatarEditing;
 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !locked) onClose();
   }}
  >
   <Dialog.Portal>
    <DialogBackdrop className="modal-backdrop" style={{zIndex: 1010}} />
    <DialogSurface
     className="conversation-info-dialog bg-background fixed top-1/2 left-1/2 z-[1011] flex max-h-[calc(100dvh-32px)] w-[min(440px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden"
     aria-describedby={undefined}
     onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
     }}
     onInteractOutside={event => event.preventDefault()}
     onEscapeKeyDown={event => {
      if (locked) event.preventDefault();
     }}
    >
     <header className="flex items-center justify-between border-b px-5 py-3">
      <Dialog.Title className="font-semibold">Настройки чата</Dialog.Title>
      <Button variant="ghost" size="icon-sm" disabled={locked} onClick={onClose} aria-label="Закрыть настройки чата">
       <X size={20} />
      </Button>
     </header>
     <div className="min-h-0 space-y-5 overflow-y-auto p-5">
      <AvatarEdit
       value={image}
       name={name}
       disabled={busy}
       label="Изменить аватар чата"
       onBusyChange={setAvatarEditing}
       onChange={value => {
        actions.setImage(value);
        actions.setError('');
       }}
      />
      <div className="flex items-center gap-4">
       <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
        Название чата
        <div className="relative">
         <Input
          ref={nameInput}
          value={name}
          maxLength={60}
          disabled={locked}
          onChange={event => actions.setName(event.target.value)}
          className="pr-10"
         />
         <Popover.Root>
          <Popover.Trigger asChild>
           <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={locked}
            aria-label="Добавить эмодзи в название"
            className="absolute top-0 right-0"
           >
            <Smile size={18} />
           </Button>
          </Popover.Trigger>
          <Popover.Portal>
           <Popover.Content
            className="bg-popover z-[1020] w-[min(320px,calc(100vw-32px))] rounded-xl border p-3 shadow-xl"
            collisionPadding={16}
           >
            <EmojiPicker
             onSelect={value => {
              const input = nameInput.current;
              const start = input?.selectionStart ?? name.length;
              const end = input?.selectionEnd ?? start;
              actions.setName((name.slice(0, start) + value + name.slice(end)).slice(0, 60));
              requestAnimationFrame(() => {
               input?.focus();
               input?.setSelectionRange(start + value.length, start + value.length);
              });
             }}
            />
           </Popover.Content>
          </Popover.Portal>
         </Popover.Root>
        </div>
       </label>
      </div>
      <label className="flex flex-col gap-2 text-sm">
       Описание <span className="text-muted-foreground text-xs">Необязательно, до 500 символов</span>
       <textarea
        value={description}
        maxLength={500}
        disabled={locked}
        onChange={event => actions.setDescription(event.target.value)}
        className="bg-input/30 focus-visible:ring-ring min-h-24 resize-y rounded-md border p-3 outline-none focus-visible:ring-2"
       />
      </label>
      <p className="text-muted-foreground text-xs">
       Название, описание и аватар видны всем участникам. Фото с диска и из буфера откроется в редакторе обрезки.
      </p>
      {error && (
       <p role="alert" className="text-destructive text-sm">
        {error}
       </p>
      )}
     </div>
     <footer className="flex justify-end gap-2 border-t p-4">
      <Button variant="ghost" disabled={locked} onClick={onClose}>
       Отмена
      </Button>
      <Button disabled={locked || !model.canSave} onClick={() => void actions.save()}>
       {busy ? 'Сохранение…' : 'Сохранить'}
      </Button>
     </footer>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
