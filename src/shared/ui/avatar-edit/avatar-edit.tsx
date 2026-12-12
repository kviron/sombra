import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Camera, Clipboard, Frame, Image, Smile, Trash2} from 'lucide-react';
import {avatarBackgrounds, clipboardAvatar, emojiAvatar} from '@/shared/lib/avatar-image';
import type {PreparedProfileImage} from '@/shared/lib/image-crop';
import {Button} from '@/shared/ui/button';
import {DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem} from '@/shared/ui/dropdown-menu';
import {Popover, PopoverAnchor, PopoverContent} from '@/shared/ui/popover';
import {EmojiPicker} from '@/shared/ui/emoji-picker';
import {ImageCropDialog} from '@/shared/ui/image-crop-dialog';

export type AvatarEditProps = {
 value?: string;
 name?: string;
 disabled?: boolean;
 label?: string;
 preview?: ReactNode;
 compact?: boolean;
 onEditFrame?: () => void;
 /** Includes clipboard reads, crop/emoji editing and saving; use to guard parent dismissal/save. */
 onBusyChange?: (busy: boolean) => void;
} & (
 | {fileOnly?: undefined; onChange: (value: string, result?: PreparedProfileImage) => void | Promise<void>}
 | {fileOnly: {accept: string; onFile: (file: File) => void}; onChange?: never}
);

/** Image input only: owners keep their own permissions, draft and save semantics. */
export function AvatarEdit({
 value = '',
 name = '',
 disabled = false,
 label = 'Изменить аватар',
 preview,
 compact = false,
 onEditFrame,
 onChange,
 onBusyChange,
 fileOnly
}: AvatarEditProps) {
 const trigger = useRef<HTMLButtonElement>(null);
 const root = useRef<HTMLDivElement>(null);
 const picker = useRef<HTMLInputElement>(null);
 const afterMenu = useRef<(() => void) | null>(null);
 const alive = useRef(true);
 const operation = useRef(false);
 const notify = useRef(onBusyChange);
 notify.current = onBusyChange;
 const [crop, setCrop] = useState<File>();
 const [pending, setPending] = useState(false);
 const [choosingEmoji, setChoosingEmoji] = useState(false);
 const [emoji, setEmoji] = useState('⭐');
 const [background, setBackground] = useState<readonly string[]>(avatarBackgrounds[0]);
 const [error, setError] = useState('');
 const editing = pending || !!crop || choosingEmoji;
 const locked = disabled || pending;
 useEffect(() => {
  alive.current = true;
  return () => {
   alive.current = false;
   notify.current?.(false);
  };
 }, []);
 useEffect(() => {
  notify.current?.(editing);
 }, [editing]);
 // Paste anywhere in this editor's dialog, without intercepting a nested dialog.
 useEffect(() => {
  const container = root.current?.closest('[role="dialog"]') ?? root.current;
  if (!container) return;
  function handlePaste(event: Event) {
   const pasteEvent = event as ClipboardEvent;
   if (locked || operation.current || crop || choosingEmoji) return;
   if (
    event.target instanceof Element &&
    event.target.closest('[role="dialog"]') !== container &&
    container !== root.current
   )
    return;
   const file = Array.from(pasteEvent.clipboardData?.files ?? []).find(item => item.type.startsWith('image/'));
   if (file) {
    event.preventDefault();
    setError('');
    if (fileOnly) fileOnly.onFile(file);
    else setCrop(file);
   }
  }
  container.addEventListener('paste', handlePaste);
  return () => container.removeEventListener('paste', handlePaste);
 }, [locked, crop, choosingEmoji, fileOnly]);
 function focus() {
  requestAnimationFrame(() => {
   if (alive.current && trigger.current?.isConnected) trigger.current.focus();
  });
 }
 function closeCrop() {
  setCrop(undefined);
  focus();
 }
 function openCrop(file: File) {
  if (locked || operation.current) return;
  setError('');
  setChoosingEmoji(false);
  if (fileOnly) fileOnly.onFile(file);
  else setCrop(file);
 }
 async function change(next: string, result?: PreparedProfileImage) {
  if (!onChange || operation.current) return;
  operation.current = true;
  setPending(true);
  setError('');
  try {
   await onChange(next, result);
   if (alive.current) {
    setCrop(undefined);
    setChoosingEmoji(false);
    focus();
   }
  } catch (reason) {
   if (alive.current) setError(reason instanceof Error ? reason.message : 'Не удалось изменить аватар');
   throw reason;
  } finally {
   operation.current = false;
   if (alive.current) setPending(false);
  }
 }
 async function paste() {
  if (locked || operation.current) return;
  operation.current = true;
  setPending(true);
  setError('');
  try {
   const file = await clipboardAvatar();
   if (alive.current) {
    setChoosingEmoji(false);
    if (fileOnly) fileOnly.onFile(file);
    else setCrop(file);
   }
  } catch (reason) {
   if (alive.current) setError(reason instanceof Error ? reason.message : 'Не удалось прочитать буфер обмена');
  } finally {
   operation.current = false;
   if (alive.current) setPending(false);
  }
 }
 function applyEmoji() {
  try {
   const dataUrl = emojiAvatar(emoji, background);
   void change(dataUrl, {
    dataUrl,
    width: 256,
    height: 256,
    mime: 'image/png',
    crop: {x: 0, y: 0, width: 100, height: 100}
   }).catch(() => {});
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Не удалось создать аватар');
  }
 }
 return (
  <div ref={root} className="min-w-0 space-y-3">
   <div className="flex flex-wrap items-center gap-3">
    <DropdownMenu>
     <DropdownMenuTrigger asChild>
      <Button
       ref={trigger}
       type="button"
       variant="ghost"
       disabled={locked}
       aria-label={label}
       onDragOver={event => {
        if (!locked && event.dataTransfer.types.includes('Files')) event.preventDefault();
       }}
       onDrop={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        const file = event.dataTransfer.files[0];
        if (file && !editing) openCrop(file);
       }}
       className={
        compact
         ? 'group relative size-[88px] shrink-0 rounded-full p-0'
         : 'group bg-accent relative size-20 shrink-0 rounded-[24px] p-0 text-3xl'
       }
      >
       {compact && (
        <span className="bg-primary text-primary-foreground border-card absolute bottom-0 left-0 z-10 grid size-7 place-items-center rounded-full border-2">
         <Camera aria-hidden="true" />
        </span>
       )}
       {preview ||
        (value ? (
         <img src={value} alt="" className="size-full rounded-[24px] object-cover" />
        ) : (
         <span aria-hidden="true">{name.trim().slice(0, 2)}</span>
        ))}
       <span className="absolute inset-0 z-10 grid place-items-center rounded-[inherit] bg-black/40 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
        <Camera aria-hidden="true" />
       </span>
      </Button>
     </DropdownMenuTrigger>
     <DropdownMenuContent
      align="start"
      className="z-[1450]"
      onCloseAutoFocus={event => {
       const open = afterMenu.current;
       afterMenu.current = null;
       if (!open || !alive.current) return;
       event.preventDefault();
       open();
      }}
     >
      <DropdownMenuItem onSelect={() => picker.current?.click()}>
       <Image />
       {fileOnly ? 'Загрузить файл' : 'Фото с диска'}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void paste()}>
       <Clipboard />
       Из буфера обмена
      </DropdownMenuItem>
      {!fileOnly && (
       <DropdownMenuItem
        onSelect={() => {
         setError('');
         afterMenu.current = () => setChoosingEmoji(true);
        }}
       >
        <Smile />
        Эмодзи как аватар
       </DropdownMenuItem>
      )}
      {onEditFrame && (
       <DropdownMenuItem
        onSelect={() => {
         afterMenu.current = onEditFrame;
        }}
       >
        <Frame />
        Рамка аватара
       </DropdownMenuItem>
      )}
      {!fileOnly && value && (
       <DropdownMenuItem onSelect={() => void change('').catch(() => {})}>
        <Trash2 />
        Удалить аватар
       </DropdownMenuItem>
      )}
     </DropdownMenuContent>
    </DropdownMenu>
    {!fileOnly && !compact && (
     <div className="grid gap-1">
      <span className="text-sm font-medium">{label}</span>
      <span className="text-muted-foreground text-xs">Фото с диска, из буфера или эмодзи</span>
      {pending && (
       <span role="status" className="text-muted-foreground text-xs">
        Обработка…
       </span>
      )}
     </div>
    )}
   </div>
   <input
    ref={picker}
    hidden
    type="file"
    accept={fileOnly?.accept ?? 'image/png,image/jpeg,image/webp'}
    aria-label={fileOnly ? label : 'Фото аватара'}
    disabled={locked}
    onChange={event => {
     const file = event.target.files?.[0];
     event.target.value = '';
     if (file) openCrop(file);
    }}
   />
   {!fileOnly && (
    <Popover
     open={choosingEmoji}
     onOpenChange={open => {
      if (!pending) setChoosingEmoji(open);
     }}
    >
     <PopoverAnchor asChild>
      <span className="block" />
     </PopoverAnchor>
     <PopoverContent
      side={compact ? 'right' : 'bottom'}
      align={compact ? 'center' : 'start'}
      collisionPadding={16}
      className="z-[1450] max-h-[var(--radix-popover-content-available-height)] w-[min(340px,calc(100vw-32px))] space-y-3 overflow-y-auto overscroll-contain"
      onCloseAutoFocus={event => {
       event.preventDefault();
       focus();
      }}
     >
      <div className="flex items-center gap-3">
       <span
        className="grid size-16 place-items-center rounded-2xl text-4xl"
        style={{
         background: `linear-gradient(135deg,${background.join(',')}${background.length === 1 ? `,${background[0]}` : ''})`
        }}
       >
        {emoji}
       </span>
       <span className="text-sm font-medium">Эмодзи и фон аватара</span>
      </div>
      <fieldset disabled={locked} className="space-y-3">
       <legend className="sr-only">Эмодзи и фон аватара</legend>
       <div className="flex flex-wrap items-center gap-2">
        {avatarBackgrounds.map((colors, index) => (
         <Button
          key={index}
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Фон ${index + 1}`}
          aria-pressed={background === colors}
          className="aria-pressed:border-primary size-8 rounded-full border-2"
          style={{background: `linear-gradient(135deg,${colors.join(',')})`}}
          onClick={() => setBackground(colors)}
         />
        ))}
        <label className="text-muted-foreground flex items-center gap-2 text-xs">
         Свой цвет
         <input
          type="color"
          aria-label="Цвет фона аватара"
          value={background[0]}
          onChange={event => setBackground([event.target.value])}
          className="size-8"
         />
        </label>
       </div>
       <EmojiPicker onSelect={setEmoji} />
      </fieldset>
      <div className="flex justify-end gap-2">
       <Button variant="ghost" disabled={pending} onClick={() => setChoosingEmoji(false)}>
        Отмена
       </Button>
       <Button disabled={locked} onClick={applyEmoji}>
        Применить
       </Button>
      </div>
     </PopoverContent>
    </Popover>
   )}
   {error && (
    <p
     role="alert"
     className={
      compact
       ? 'bg-popover text-destructive absolute bottom-full left-0 mb-1 w-64 rounded-md border p-2 text-sm'
       : 'text-destructive text-sm'
     }
    >
     {error}
    </p>
   )}
   {crop && (
    <ImageCropDialog
     file={crop}
     kind="avatar"
     onClose={closeCrop}
     onConfirm={result => change(result.dataUrl, result)}
    />
   )}
  </div>
 );
}
