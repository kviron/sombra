import {useEffect, useRef, useState} from 'react';
import {Dialog, Popover} from 'radix-ui';
import {Camera, Clipboard, Image, Smile, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {EmojiPicker} from '@/shared/ui/emoji-picker';
import {ImageCropDialog} from '@/shared/ui/image-crop-dialog';
import {DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem} from '@/shared/ui/dropdown-menu';
import type {ConversationInfoModel} from '../model/use-conversation-info';
import {avatarBackgrounds, clipboardAvatar, emojiAvatar} from '../model/group-avatar';

export function GroupDialogSettings({
 model,
 onClose,
 restoreFocus
}: {
 model: ConversationInfoModel;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 const {name, image, description, busy, error, crop, actions} = model;
 const alive = useRef(true);
 useEffect(() => {
  alive.current = true;
  return () => {
   alive.current = false;
  };
 }, []);
 const avatar = useRef<HTMLButtonElement>(null);
 const closeCrop = () => {
  actions.setCrop(undefined);
  requestAnimationFrame(() => avatar.current?.focus());
 };
 const file = useRef<HTMLInputElement>(null);
 const nameInput = useRef<HTMLInputElement>(null);
 const [choosingEmoji, setChoosingEmoji] = useState(false);
 const [emoji, setEmoji] = useState('⭐');
 const [background, setBackground] = useState<readonly string[]>(avatarBackgrounds[0]);
 const [clipboardBusy, setClipboardBusy] = useState(false);
 const locked = busy || clipboardBusy;
 function applyEmoji(value: string, colors: readonly string[]) {
  setEmoji(value);
  setBackground(colors);
  try {
   actions.setImage(emojiAvatar(value, colors));
   actions.setError('');
  } catch (reason) {
   actions.setError(reason instanceof Error ? reason.message : 'Не удалось создать аватар');
  }
 }
 async function paste() {
  setClipboardBusy(true);
  try {
   const imageFile = await clipboardAvatar();
   if (alive.current) {
    actions.setCrop(imageFile);
    actions.setError('');
   }
  } catch (reason) {
   if (alive.current) actions.setError(reason instanceof Error ? reason.message : 'Не удалось прочитать буфер обмена');
  } finally {
   if (alive.current) setClipboardBusy(false);
  }
 }
 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !locked && !crop) onClose();
   }}
  >
   <Dialog.Portal>
    <Dialog.Overlay className="modal-backdrop" style={{zIndex: 1010}} />
    <Dialog.Content
     className="conversation-info-dialog bg-background fixed top-1/2 left-1/2 z-[1011] flex max-h-[calc(100dvh-32px)] w-[min(440px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden"
     aria-describedby={undefined}
     onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
     }}
     onInteractOutside={event => event.preventDefault()}
     onEscapeKeyDown={event => {
      if (locked || crop) event.preventDefault();
     }}
    >
     <header className="flex items-center justify-between border-b px-5 py-3">
      <Dialog.Title className="font-semibold">Настройки чата</Dialog.Title>
      <Button variant="ghost" size="icon-sm" disabled={locked} onClick={onClose} aria-label="Закрыть настройки чата">
       <X size={20} />
      </Button>
     </header>
     <div
      className="min-h-0 space-y-5 overflow-y-auto p-5"
      onPaste={event => {
       const imageFile = Array.from(event.clipboardData.files).find(item => item.type.startsWith('image/'));
       if (imageFile && !locked) {
        event.preventDefault();
        actions.setCrop(imageFile);
       }
      }}
     >
      <div className="flex items-center gap-4">
       <DropdownMenu>
        <DropdownMenuTrigger asChild>
         <button
          type="button"
          disabled={locked}
          ref={avatar}
          className="group bg-accent relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-[24px] text-3xl"
          aria-label="Изменить аватар чата"
         >
          {image ? <img src={image} alt="" className="size-full object-cover" /> : name.trim().slice(0, 2)}
          <span className="absolute inset-0 grid place-items-center bg-black/40 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
           <Camera />
          </span>
         </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="z-[1020]" align="start">
         <DropdownMenuItem onSelect={() => file.current?.click()}>
          <Image />
          Фото с диска
         </DropdownMenuItem>
         <DropdownMenuItem onSelect={() => void paste()}>
          <Clipboard />
          Из буфера обмена
         </DropdownMenuItem>
         <DropdownMenuItem
          onSelect={() => {
           setChoosingEmoji(true);
           applyEmoji(emoji, background);
          }}
         >
          <Smile />
          Эмодзи как аватар
         </DropdownMenuItem>
         {image && (
          <DropdownMenuItem
           onSelect={() => {
            actions.setImage('');
            setChoosingEmoji(false);
           }}
          >
           Удалить аватар
          </DropdownMenuItem>
         )}
        </DropdownMenuContent>
       </DropdownMenu>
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
      <input
       ref={file}
       type="file"
       hidden
       accept="image/png,image/jpeg,image/webp"
       aria-label="Фото чата"
       onChange={event => {
        const selected = event.target.files?.[0];
        event.target.value = '';
        if (selected) {
         setChoosingEmoji(false);
         actions.setCrop(selected);
        }
       }}
      />
      {choosingEmoji && (
       <section className="space-y-3 rounded-xl border p-3" aria-label="Эмодзи и фон аватара">
        <div className="flex flex-wrap items-center gap-2">
         {avatarBackgrounds.map((colors, index) => (
          <button
           type="button"
           key={index}
           aria-label={`Фон ${index + 1}`}
           aria-pressed={background === colors}
           className="aria-pressed:border-primary size-8 rounded-full border-2"
           style={{background: `linear-gradient(135deg,${colors.join(',')})`}}
           onClick={() => applyEmoji(emoji, colors)}
          />
         ))}
         <label className="text-muted-foreground flex items-center gap-2 text-xs">
          Свой цвет
          <input
           type="color"
           aria-label="Цвет фона аватара"
           value={background[0]}
           onChange={event => applyEmoji(emoji, [event.target.value])}
           className="size-8"
          />
         </label>
        </div>
        <EmojiPicker onSelect={value => applyEmoji(value, background)} />
       </section>
      )}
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
     {crop && (
      <ImageCropDialog
       file={crop}
       kind="avatar"
       onClose={closeCrop}
       onConfirm={result => {
        setChoosingEmoji(false);
        actions.setImage(result.dataUrl);
        closeCrop();
       }}
      />
     )}
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
