import {SettingsField} from '@/shared/ui/settings-field';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {AlertDialog, Dialog} from 'radix-ui';
import {cn} from '@/shared/lib/utils';
import {Plus, Smile, Sticker as StickerIcon, Trash2, X} from 'lucide-react';
import {Popover, PopoverTrigger, PopoverContent} from '@/shared/ui/popover';
import {EmojiPicker} from '@/shared/ui/emoji-picker';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {Label} from '@/shared/ui/label';
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from '@/shared/ui/select';
import type {Sticker} from '@/shared/types';
import type {StickerPackShareMode} from '@/shared/types/sticker-pack-sharing';
import type {StickerTransferMode} from '@/shared/types/sticker-transfer';
import type {StickerPackEdit} from '../model/sticker-library';
import {
 maxKeywords,
 maxKeywordLength,
 maxPackNameLength,
 maxStickerNameLength,
 stickerImageError,
 stickerKeywords
} from '../model/sticker-library-rules';
import {StickerImage} from './sticker-image';

export const stickerDialogOverlay = 'fixed inset-0 z-[1050] bg-black/55';
export const stickerDialogContent =
 'bg-background text-foreground fixed top-1/2 left-1/2 z-[1051] grid max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-xl border p-5 shadow-lg outline-none';

export function StickerConfirmationDialog({
 title,
 description,
 label,
 destructive,
 busy,
 error,
 onConfirm,
 onClose,
 restoreFocus
}: {
 title: string;
 description: string;
 label: string;
 destructive?: boolean;
 busy: boolean;
 error: string;
 onConfirm: () => void;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 return (
  <AlertDialog.Root
   open
   onOpenChange={open => {
    if (!open && !busy) onClose();
   }}
  >
   <AlertDialog.Portal>
    <AlertDialog.Overlay className={stickerDialogOverlay} />
    <AlertDialog.Content
     data-sticker-settings-dialog
     className={cn(stickerDialogContent, 'max-w-md')}
     onEscapeKeyDown={event => {
      if (busy) event.preventDefault();
     }}
     onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
     }}
    >
     <AlertDialog.Title className="text-sm font-semibold">{title}</AlertDialog.Title>
     <AlertDialog.Description className="text-muted-foreground text-sm">{description}</AlertDialog.Description>
     {error && (
      <p role="alert" className="text-destructive text-sm">
       {error}
      </p>
     )}
     <div className="flex justify-end gap-2">
      <AlertDialog.Cancel asChild>
       <Button type="button" variant="outline" size="sm" disabled={busy}>
        Отмена
       </Button>
      </AlertDialog.Cancel>
      <Button
       type="button"
       variant={destructive ? 'destructive' : 'default'}
       size="sm"
       isLoading={busy}
       onClick={onConfirm}
      >
       {label}
      </Button>
     </div>
    </AlertDialog.Content>
   </AlertDialog.Portal>
  </AlertDialog.Root>
 );
}

type Save = (edit: StickerPackEdit) => Promise<boolean>;

function EditorDialog({
 title,
 description,
 busy,
 onClose,
 restoreFocus,
 children
}: {
 title: string;
 description: string;
 busy: boolean;
 onClose: () => void;
 restoreFocus: () => void;
 children: ReactNode;
}) {
 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !busy) onClose();
   }}
  >
   <Dialog.Portal>
    <Dialog.Overlay className={stickerDialogOverlay} />
    <Dialog.Content
     data-sticker-settings-dialog
     className={stickerDialogContent}
     onOpenAutoFocus={event => {
      const field =
       event.target instanceof HTMLElement
        ? event.target.querySelector<HTMLInputElement>('form input:not([hidden]):not(:disabled)')
        : null;
      if (field) {
       event.preventDefault();
       field.focus({preventScroll: true});
       field.select();
      }
     }}
     onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
     }}
     onEscapeKeyDown={event => {
      if (busy) event.preventDefault();
     }}
     onInteractOutside={event => {
      if (busy) event.preventDefault();
     }}
    >
     <header className="flex items-start justify-between gap-2">
      <div className="grid gap-1">
       <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
       <Dialog.Description className="text-muted-foreground text-xs wrap-anywhere">{description}</Dialog.Description>
      </div>
      <Dialog.Close asChild>
       <Button type="button" variant="ghost" size="icon-sm" aria-label="Закрыть" disabled={busy}>
        <X />
       </Button>
      </Dialog.Close>
     </header>
     {children}
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
 );
}

export function StickerPackShareDialog({
 title,
 mode,
 recipients,
 busy,
 error,
 onShare,
 onClose,
 restoreFocus
}: {
 title: string;
 mode: StickerPackShareMode;
 recipients: readonly {id: string; name: string}[];
 busy: boolean;
 error: string;
 onShare: (recipient: string) => Promise<boolean>;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 const [recipient, setRecipient] = useState('');
 const giving = mode === 'give';
 const label = giving ? 'Отдать' : 'Подарить';
 const valid = recipients.some(friend => friend.id === recipient);
 return (
  <EditorDialog
   title={`${label} «${title}»`}
   description={
    giving
     ? 'Друг станет владельцем набора, а набор исчезнет из вашей библиотеки и общего каталога.'
     : 'Друг сможет отправлять стикеры из набора. Управление набором остаётся у вас.'
   }
   busy={busy}
   onClose={onClose}
   restoreFocus={restoreFocus}
  >
   <form
    className="grid gap-3"
    onSubmit={event => {
     event.preventDefault();
     if (valid && !busy) void onShare(recipient);
    }}
   >
    <Select value={recipient} onValueChange={setRecipient} disabled={busy}>
     <SelectTrigger className="w-full" aria-label="Выберите друга">
      <SelectValue placeholder="Выберите друга" />
     </SelectTrigger>
     <SelectContent position="popper" className="z-[1060]">
      <SelectGroup>
       {recipients.map(friend => (
        <SelectItem key={friend.id} value={friend.id}>
         {friend.name}
        </SelectItem>
       ))}
      </SelectGroup>
     </SelectContent>
    </Select>
    {error && (
     <p role="alert" className="text-destructive text-sm">
      {error}
     </p>
    )}
    <div className="flex justify-end gap-2">
     <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
      Отмена
     </Button>
     <Button type="submit" variant={giving ? 'destructive' : 'default'} size="sm" isLoading={busy} disabled={!valid}>
      {label}
     </Button>
    </div>
   </form>
  </EditorDialog>
 );
}

export function StickerTransferDialog({
 mode,
 count,
 targets,
 busy,
 error,
 onTransfer,
 onClose,
 restoreFocus
}: {
 mode: StickerTransferMode;
 count: number;
 targets: {id: string; name: string}[];
 busy: boolean;
 error: string;
 onTransfer: (targetId: string) => void;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 const [targetId, setTargetId] = useState('');
 const action = mode === 'move' ? 'Перенести' : 'Копировать';
 return (
  <EditorDialog
   title={`${action} в набор`}
   description={`Выберите набор. Стикеров выбрано: ${count}.`}
   busy={busy}
   onClose={onClose}
   restoreFocus={restoreFocus}
  >
   <form
    className="grid gap-3"
    onSubmit={event => {
     event.preventDefault();
     if (!busy && targets.some(target => target.id === targetId)) onTransfer(targetId);
    }}
   >
    <Select value={targetId} onValueChange={setTargetId} disabled={busy}>
     <SelectTrigger className="w-full" aria-label="Набор назначения">
      <SelectValue placeholder="Выберите набор" />
     </SelectTrigger>
     <SelectContent position="popper" className="z-[1060]">
      <SelectGroup>
       {targets.map(({id, name}) => (
        <SelectItem key={id} value={id}>
         {name}
        </SelectItem>
       ))}
      </SelectGroup>
     </SelectContent>
    </Select>
    {error && (
     <p role="alert" className="text-destructive text-sm">
      {error}
     </p>
    )}
    <div className="flex justify-end gap-2">
     <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
      Отмена
     </Button>
     <Button type="submit" size="sm" isLoading={busy} disabled={!targets.some(target => target.id === targetId)}>
      {action}
     </Button>
    </div>
   </form>
  </EditorDialog>
 );
}

export function StickerItemPreview({
 item,
 onClose,
 restoreFocus
}: {
 item: Sticker;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 return (
  <EditorDialog
   title={item.name}
   description="Просмотр стикера"
   busy={false}
   onClose={onClose}
   restoreFocus={restoreFocus}
  >
   <StickerImage sticker={item} original className="aspect-square size-auto w-full max-w-72 justify-self-center" />
  </EditorDialog>
 );
}

export function PackNameEditor({
 title,
 busy,
 error,
 onSave,
 onClose,
 restoreFocus
}: {
 title: string;
 busy: boolean;
 error: string;
 onSave: Save;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 const [name, setName] = useState(title);
 const valid = !!name.trim() && name.trim() !== title;
 return (
  <EditorDialog
   title="Переименовать набор"
   description={`Текущее название «${title}»`}
   busy={busy}
   onClose={onClose}
   restoreFocus={restoreFocus}
  >
   <form
    className="grid gap-4"
    onSubmit={event => {
     event.preventDefault();
     if (valid && !busy)
      void onSave({type: 'rename', name: name.trim()}).then(saved => {
       if (saved) onClose();
      });
    }}
   >
    <SettingsField
     label={<Label htmlFor="sticker-edit-pack-name">Название набора</Label>}
     control={
      <Input
       id="sticker-edit-pack-name"
       required
       maxLength={maxPackNameLength}
       value={name}
       disabled={busy}
       onChange={event => setName(event.target.value)}
      />
     }
    />
    {error && (
     <p role="alert" className="text-destructive text-sm">
      {error}
     </p>
    )}
    <div className="flex justify-end gap-2">
     <Dialog.Close asChild>
      <Button type="button" variant="outline" size="sm" disabled={busy}>
       Отмена
      </Button>
     </Dialog.Close>
     <Button size="sm" isLoading={busy} loadingText="Сохраняем…" disabled={!valid}>
      Сохранить
     </Button>
    </div>
   </form>
  </EditorDialog>
 );
}

export function EmotionEditor({
 item,
 packTitle,
 busy,
 error,
 onSave,
 onClose,
 onDelete,
 restoreFocus
}: {
 item?: Sticker;
 packTitle: string;
 busy: boolean;
 error: string;
 onSave: Save;
 onClose: () => void;
 onDelete?: () => void;
 restoreFocus: () => void;
}) {
 const [name, setName] = useState(item?.name ?? '');
 const [keywords, setKeywords] = useState(item?.keywords ?? []);
 const [draft, setDraft] = useState('');
 const [emojiOpen, setEmojiOpen] = useState(false);
 const [file, setFile] = useState<File>();
 const [preview, setPreview] = useState('');
 const [fileError, setFileError] = useState('');
 const input = useRef<HTMLInputElement>(null);
 const allWords = stickerKeywords([...keywords, draft]) ?? [];
 const valid = !!name.trim() && !!(item || file) && allWords.length > 0 && !fileError;
 useEffect(() => {
  if (!file) return;
  const url = URL.createObjectURL(file);
  setPreview(url);
  return () => URL.revokeObjectURL(url);
 }, [file]);

 function addWord() {
  if (!draft.trim() || keywords.length >= maxKeywords) return;
  setKeywords(allWords);
  setDraft('');
 }

 return (
  <EditorDialog
   title={item ? 'Редактировать эмоцию' : 'Новая эмоция'}
   description={`Набор «${packTitle}»`}
   busy={busy}
   onClose={onClose}
   restoreFocus={restoreFocus}
  >
   <form
    className="grid gap-4"
    onSubmit={event => {
     event.preventDefault();
     if (valid && !busy)
      void onSave({type: 'save', sticker: item?.id, name: name.trim(), keywords: allWords, file}).then(saved => {
       if (saved) onClose();
      });
    }}
   >
    <div className="grid items-start gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
     <div className="grid justify-items-center gap-2">
      <span className="grid size-24 place-items-center rounded-lg border">
       {preview ? (
        <img src={preview} className="size-20 object-contain" alt="Предпросмотр изображения" />
       ) : item ? (
        <StickerImage sticker={item} className="size-20" />
       ) : (
        <StickerIcon className="text-muted-foreground" aria-hidden="true" />
       )}
      </span>
      <input
       hidden
       ref={input}
       type="file"
       accept="image/png,image/webp"
       onChange={event => {
        const next = event.target.files?.[0];
        event.target.value = '';
        if (!next) return;
        const problem = stickerImageError(next);
        setFileError(problem);
        if (!problem) setFile(next);
       }}
      />
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
       {item || file ? 'Заменить' : 'Выбрать файл'}
      </Button>
     </div>
     <div className="grid gap-3">
      <SettingsField
       label={<Label htmlFor="sticker-edit-name">Название</Label>}
       control={
        <Input
         id="sticker-edit-name"
         required
         maxLength={maxStickerNameLength}
         value={name}
         disabled={busy}
         placeholder="Например, Спасибо"
         onChange={event => setName(event.target.value)}
        />
       }
      />
      <SettingsField
       label={<Label htmlFor="sticker-edit-keyword">Ключевые слова</Label>}
       control={
        <div className="flex w-full items-center gap-2">
         <div className="relative min-w-0 flex-1">
          <Input
           id="sticker-edit-keyword"
           className="min-w-0 pr-9"
           value={draft}
           maxLength={maxKeywordLength}
           disabled={busy || keywords.length >= maxKeywords}
           placeholder="Слово или эмодзи"
           onChange={event => setDraft(event.target.value)}
           onKeyDown={event => {
            if (event.key === 'Enter') {
             event.preventDefault();
             addWord();
            }
           }}
          />
          <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
           <PopoverTrigger asChild>
            <Button
             type="button"
             variant="ghost"
             size="icon-sm"
             className="absolute top-0 right-0"
             aria-label="Добавить эмодзи в ключевые слова"
             disabled={busy || allWords.length >= maxKeywords}
            >
             <Smile size={18} />
            </Button>
           </PopoverTrigger>
           <PopoverContent align="end" collisionPadding={16} className="z-[1060] w-[min(320px,calc(100vw-32px))] p-3">
            <EmojiPicker
             onSelect={emoji => {
              if (busy || allWords.length >= maxKeywords) return;
              setKeywords(stickerKeywords([...allWords, emoji]) ?? keywords);
              setDraft('');
              setEmojiOpen(false);
             }}
            />
           </PopoverContent>
          </Popover>
         </div>
         <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="Добавить ключевое слово"
          disabled={busy || !draft.trim() || keywords.length >= maxKeywords}
          onClick={addWord}
         >
          <Plus />
         </Button>
        </div>
       }
       footer={
        !!keywords.length && (
         <div className="flex flex-wrap gap-1.5">
          {keywords.map(word => (
           <Badge key={word} variant="secondary" className="h-auto max-w-full whitespace-normal">
            <span className="min-w-0 wrap-anywhere">{word}</span>
            <Button
             type="button"
             variant="ghost"
             size="icon-xs"
             disabled={busy}
             aria-label={`Убрать ключевое слово «${word}»`}
             onClick={() => setKeywords(words => words.filter(value => value !== word))}
            >
             <X />
            </Button>
           </Badge>
          ))}
         </div>
        )
       }
      />
     </div>
    </div>
    {(fileError || error) && (
     <p role="alert" className="text-destructive text-sm">
      {fileError || error}
     </p>
    )}
    <footer className="flex flex-wrap items-center justify-end gap-2">
     {onDelete && (
      <Button
       type="button"
       variant="ghost"
       size="sm"
       className="text-destructive mr-auto"
       disabled={busy}
       onClick={onDelete}
      >
       <Trash2 /> Удалить
      </Button>
     )}
     <Dialog.Close asChild>
      <Button type="button" variant="outline" size="sm" disabled={busy}>
       Отмена
      </Button>
     </Dialog.Close>
     <Button size="sm" isLoading={busy} loadingText={item ? 'Сохраняем…' : 'Добавляем…'} disabled={!valid}>
      {item ? 'Сохранить' : 'Добавить в набор'}
     </Button>
    </footer>
   </form>
  </EditorDialog>
 );
}
