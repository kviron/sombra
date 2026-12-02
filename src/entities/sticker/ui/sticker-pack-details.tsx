import {Fragment, useRef, useState, type ReactNode} from 'react';
import {AlertDialog} from 'radix-ui';
import {ChevronLeft, ChevronRight, Pencil, Plus, Trash2, X} from 'lucide-react';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {Checkbox} from '@/shared/ui/checkbox';
import {Input} from '@/shared/ui/input';
import {Separator} from '@/shared/ui/separator';
import {cn} from '@/shared/lib/utils';
import type {Sticker} from '@/shared/types';
import {changeLibraryPack, editStickerPack, removeLibraryPack, type StickerPackEdit} from '../model/sticker-library';
import {StickerImage} from './sticker-image';
import {EmotionEditor, PackNameEditor, stickerDialogContent, stickerDialogOverlay} from './sticker-pack-dialogs';

const pageSize = 12;
const cell = 'grid min-w-0 content-start justify-items-center gap-1 rounded-lg border px-2 py-2.5 text-center';

function StickerPagination({page, pages, onPage}: {page: number; pages: number; onPage: (page: number) => void}) {
 const visible = Array.from({length: pages}, (_, i) => i + 1).filter(
  number => number === 1 || number === pages || Math.abs(number - page) <= 1
 );
 return (
  <nav className="flex flex-wrap items-center gap-1" aria-label="Страницы стикеров">
   <Button
    type="button"
    variant="outline"
    size="icon-sm"
    aria-label="Предыдущая страница стикеров"
    disabled={page === 1}
    onClick={() => onPage(page - 1)}
   >
    <ChevronLeft />
   </Button>
   {visible.map((number, i) => (
    <Fragment key={number}>
     {i > 0 && number - visible[i - 1] > 1 && (
      <span className="text-muted-foreground px-1 text-sm" aria-hidden="true">
       …
      </span>
     )}
     <Button
      type="button"
      variant={number === page ? 'secondary' : 'ghost'}
      size="icon-sm"
      aria-current={number === page ? 'page' : undefined}
      aria-label={`Страница ${number}`}
      onClick={() => onPage(number)}
     >
      {number}
     </Button>
    </Fragment>
   ))}
   <Button
    type="button"
    variant="outline"
    size="icon-sm"
    aria-label="Следующая страница стикеров"
    disabled={page === pages}
    onClick={() => onPage(page + 1)}
   >
    <ChevronRight />
   </Button>
  </nav>
 );
}

type Confirmation = {
 title: string;
 description: string;
 label: string;
 action: () => Promise<unknown>;
 destructive?: boolean;
 after?: () => void;
};

export function StickerPackDetails({
 id,
 title,
 items,
 badge,
 count = items.length,
 onClose,
 personal,
 footer
}: {
 id?: string;
 title: string;
 items: Sticker[];
 badge: string;
 count?: number;
 onClose?: () => void;
 personal?: {
  bot?: string;
  catalog?: boolean;
  editing?: boolean;
  refresh: () => Promise<unknown>;
  legacyRemove: (sticker: Sticker) => void;
  legacyBusy?: boolean;
  onRename: () => void;
 };
 footer?: ReactNode;
}) {
 const [query, setQuery] = useState('');
 const [requestedPage, setPage] = useState(1);
 const [selecting, setSelecting] = useState(false);
 const [selected, setSelected] = useState(() => new Set<string>());
 const [editor, setEditor] = useState<'new' | Sticker | null>(null);
 const [renaming, setRenaming] = useState(false);
 const [confirmation, setConfirmation] = useState<Confirmation>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const pending = useRef(false);
 const dialogTrigger = useRef<HTMLElement>(null);
 const confirmTrigger = useRef<HTMLElement>(null);
 const addButton = useRef<HTMLButtonElement>(null);
 const selectionButton = useRef<HTMLButtonElement>(null);
 const heading = useRef<HTMLHeadingElement>(null);
 const source = items[0];
 const pack = source?.pack;
 const installed = !!source?.packInstalled;
 const editable = !!(personal?.editing && source?.pack && source.packId && !installed);
 const key = query.trim().toLocaleLowerCase('ru');
 const filtered = items.filter(item =>
  [item.name, ...(item.keywords ?? [])].some(value => value.toLocaleLowerCase('ru').includes(key))
 );
 const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
 const page = Math.min(requestedPage, pages);
 const start = (page - 1) * pageSize;
 const visible = filtered.slice(start, start + pageSize);
 const selectedIds = items.filter(item => selected.has(item.id)).map(item => item.id);
 const pageSelection = visible.filter(item => selected.has(item.id)).length;
 const wholePackSelected = selectedIds.length === items.length && selectedIds.length > 0;

 function mark(ids: string[], checked: boolean) {
  setSelected(previous => {
   const next = new Set(previous);
   for (const id of ids) {
    if (checked) next.add(id);
    else next.delete(id);
   }
   return next;
  });
 }

 async function run(action: () => Promise<unknown>, message = '') {
  if (pending.current) return false;
  pending.current = true;
  setBusy(true);
  setError('');
  setNotice('');
  try {
   await action();
   setNotice(message);
   return true;
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Не удалось сохранить изменения.');
   return false;
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 function save(edit: StickerPackEdit) {
  if (!personal) return Promise.resolve(false);
  if (edit.type === 'rename') personal.onRename();
  const message =
   edit.type === 'rename'
    ? 'Название набора изменено.'
    : edit.type === 'save' && !edit.sticker
      ? 'Эмоция добавлена в набор.'
      : 'Эмоция сохранена.';
  return run(() => editStickerPack(source, edit, personal.refresh, personal.bot), message);
 }

 function restoreEditorFocus() {
  const trigger = dialogTrigger.current;
  (trigger?.isConnected ? trigger : (addButton.current ?? heading.current))?.focus({preventScroll: true});
 }

 function openConfirmation(options: Confirmation) {
  confirmTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  setError('');
  setConfirmation(options);
 }

 function askRemove(ids: string[]) {
  if (!personal) return;
  const multiple = ids.length > 1;
  openConfirmation({
   title: multiple ? 'Удалить выбранные эмоции?' : 'Удалить стикер?',
   description: 'Уже отправленные стикеры сохранятся в переписках.',
   label: multiple ? `Удалить (${ids.length})` : 'Удалить',
   destructive: true,
   action: () => editStickerPack(source, {type: 'remove', stickers: ids}, personal.refresh, personal.bot),
   after: () => {
    setEditor(null);
    mark(ids, false);
    setNotice(multiple ? 'Выбранные эмоции удалены.' : 'Эмоция удалена.');
   }
  });
 }

 function changePack() {
  if (!personal) return;
  const action = async () => {
   await changeLibraryPack(source);
   await personal.refresh();
  };
  if (source.packPublic && !installed) {
   void run(action, 'Набор снят с публикации.');
   return;
  }
  openConfirmation(
   installed
    ? {
       title: 'Убрать набор из моих стикеров?',
       description: 'Набор останется в каталоге, если автор продолжает его публиковать.',
       label: 'Убрать набор',
       destructive: true,
       action
      }
    : {
       title: 'Опубликовать набор?',
       description: 'Другие пользователи смогут найти этот набор в общем каталоге и добавить его.',
       label: 'Опубликовать',
       action,
       after: () => setNotice('Набор опубликован.')
      }
  );
 }

 return (
  <section
   id={id}
   aria-label={title}
   className={cn('grid min-w-0 gap-4', onClose && 'settings-sticker-card rounded-xl border p-4')}
  >
   <div className="flex items-start justify-between gap-2">
    <div className="grid min-w-0 gap-1">
     <div className="flex flex-wrap items-center gap-2">
      <h3 ref={heading} tabIndex={-1} className="min-w-0 text-sm font-semibold wrap-anywhere">
       {title}
      </h3>
      {editable && (
       <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Переименовать набор"
        disabled={busy}
        onClick={event => {
         dialogTrigger.current = event.currentTarget;
         setError('');
         setRenaming(true);
        }}
       >
        <Pencil />
       </Button>
      )}
      <Badge variant="secondary">{badge}</Badge>
     </div>
     <p className="text-muted-foreground text-xs">{count} шт.</p>
    </div>
    {onClose && (
     <Button type="button" size="icon-sm" variant="ghost" aria-label="Свернуть набор" disabled={busy} onClick={onClose}>
      <X />
     </Button>
    )}
   </div>
   <div className="flex flex-wrap items-center gap-2">
    <Input
     type="search"
     value={query}
     onChange={event => {
      setQuery(event.target.value);
      setPage(1);
     }}
     className="min-w-0 flex-1 basis-48"
     placeholder="Поиск по названию или слову"
     aria-label="Поиск по названию или ключевому слову"
    />
    {editable && (
     <>
      <Button
       ref={selectionButton}
       type="button"
       size="sm"
       variant="outline"
       aria-pressed={selecting}
       disabled={busy}
       onClick={() => {
        setSelecting(!selecting);
        setSelected(new Set());
       }}
      >
       {selecting ? 'Завершить выбор' : 'Выбрать'}
      </Button>
      {!selecting && (
       <Button
        ref={addButton}
        type="button"
        size="sm"
        disabled={busy}
        onClick={event => {
         dialogTrigger.current = event.currentTarget;
         setError('');
         setEditor('new');
        }}
       >
        <Plus /> {onClose ? 'Добавить эмоцию' : 'Добавить'}
       </Button>
      )}
     </>
    )}
   </div>
   {selecting && (
    <div className="grid gap-2 rounded-lg border px-3 py-2">
     <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="flex min-h-7 cursor-pointer items-center gap-2 text-sm">
       <Checkbox
        checked={pageSelection > 0 && (pageSelection === visible.length || 'indeterminate')}
        disabled={busy || !visible.length}
        onCheckedChange={checked =>
         mark(
          visible.map(item => item.id),
          checked === true
         )
        }
       />
       Выбрать на странице
      </label>
      <div className="flex flex-wrap items-center gap-2">
       <span className="text-muted-foreground text-xs" aria-live="polite">
        Выбрано: {selectedIds.length}
       </span>
       <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={busy || !selectedIds.length || wholePackSelected}
        onClick={() => askRemove(selectedIds)}
       >
        <Trash2 /> Удалить выбранные
       </Button>
      </div>
     </div>
     {wholePackSelected && <p className="text-muted-foreground text-xs">Чтобы удалить все эмоции, удалите набор.</p>}
    </div>
   )}
   {visible.length ? (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,88px),1fr))] gap-2" aria-label="Стикеры набора">
     {visible.map(item => {
      const contents = (
       <>
        <StickerImage sticker={item} className="size-12" />
        <span className="w-full truncate text-xs" title={item.name}>
         {item.name}
        </span>
        {!!item.keywords?.length && (
         <span className="text-muted-foreground w-full truncate text-[0.6875rem]" title={item.keywords.join(', ')}>
          {item.keywords[0]}
         </span>
        )}
       </>
      );
      if (selecting)
       return (
        <label
         key={item.id}
         className={cn(
          cell,
          'hover:bg-muted/50 relative cursor-pointer',
          selected.has(item.id) && 'border-primary bg-muted/50'
         )}
        >
         <Checkbox
          className="absolute top-2 left-2"
          checked={selected.has(item.id)}
          aria-label={`Выбрать «${item.name}»`}
          disabled={busy}
          onCheckedChange={checked => mark([item.id], checked === true)}
         />
         {contents}
        </label>
       );
      if (editable)
       return (
        <Button
         key={item.id}
         type="button"
         variant="outline"
         className={cn(cell, 'h-auto font-normal')}
         aria-label={`Редактировать «${item.name}»`}
         aria-haspopup="dialog"
         disabled={busy}
         onClick={event => {
          dialogTrigger.current = event.currentTarget;
          setError('');
          setEditor(item);
         }}
        >
         {contents}
        </Button>
       );
      return (
       <div key={item.id} className={cell}>
        {contents}
        {personal && !installed && (
         <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={`Удалить стикер «${item.name}»`}
          disabled={personal.legacyBusy}
          onClick={() => personal.legacyRemove(item)}
         >
          Удалить
         </Button>
        )}
       </div>
      );
     })}
    </div>
   ) : (
    <p className="text-muted-foreground text-sm">Ничего не найдено. Попробуйте другое название или слово.</p>
   )}
   {pages > 1 && (
    <div className="flex flex-wrap items-center justify-between gap-2">
     <p className="text-muted-foreground text-xs" aria-live="polite">
      {start + 1}–{Math.min(start + pageSize, filtered.length)} из {filtered.length}
     </p>
     <StickerPagination page={page} pages={pages} onPage={setPage} />
    </div>
   )}
   <Separator />
   <div className="flex flex-wrap items-center justify-between gap-2">
    {personal && personal.catalog && source.packId && (
     <Button type="button" size="sm" variant="outline" disabled={busy} onClick={changePack}>
      {installed ? 'Убрать из моих стикеров' : source.packPublic ? 'Снять с публикации' : 'Опубликовать набор'}
     </Button>
    )}
    {personal && !installed && pack && (
     <Button
      type="button"
      size="sm"
      variant="ghost"
      className="text-destructive ml-auto"
      disabled={busy}
      onClick={() =>
       openConfirmation({
        title: 'Удалить набор?',
        description: 'Набор будет удалён из вашей коллекции. Уже отправленные стикеры сохранятся в переписках.',
        label: 'Удалить',
        destructive: true,
        action: async () => {
         await removeLibraryPack(pack, personal.bot);
         await personal.refresh();
        }
       })
      }
     >
      <Trash2 /> Удалить набор
     </Button>
    )}
    {footer}
   </div>
   {!confirmation && !editor && !renaming && error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
   {notice && (
    <p role="status" className="text-muted-foreground text-sm">
     {notice}
    </p>
   )}
   {renaming && (
    <PackNameEditor
     title={title}
     busy={busy}
     error={error}
     onSave={save}
     onClose={() => {
      setRenaming(false);
      setError('');
     }}
     restoreFocus={restoreEditorFocus}
    />
   )}
   {editor && (
    <EmotionEditor
     item={editor === 'new' ? undefined : editor}
     packTitle={title}
     busy={busy}
     error={confirmation ? '' : error}
     onSave={save}
     onClose={() => {
      setEditor(null);
      setError('');
     }}
     onDelete={editor !== 'new' && items.length > 1 ? () => askRemove([editor.id]) : undefined}
     restoreFocus={restoreEditorFocus}
    />
   )}
   {confirmation && (
    <AlertDialog.Root
     open
     onOpenChange={open => {
      if (!open && !pending.current) {
       setConfirmation(undefined);
       setError('');
      }
     }}
    >
     <AlertDialog.Portal>
      <AlertDialog.Overlay className={stickerDialogOverlay} />
      <AlertDialog.Content
       data-sticker-settings-dialog
       className={cn(stickerDialogContent, 'max-w-md')}
       onEscapeKeyDown={event => {
        if (pending.current) event.preventDefault();
       }}
       onCloseAutoFocus={event => {
        event.preventDefault();
        const trigger = confirmTrigger.current;
        (trigger?.isConnected && !trigger.matches(':disabled')
         ? trigger
         : (selectionButton.current ?? heading.current)
        )?.focus({preventScroll: true});
       }}
      >
       <AlertDialog.Title className="text-sm font-semibold">{confirmation.title}</AlertDialog.Title>
       <AlertDialog.Description className="text-muted-foreground text-sm">
        {confirmation.description}
       </AlertDialog.Description>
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
         variant={confirmation.destructive ? 'destructive' : 'default'}
         size="sm"
         disabled={busy}
         onClick={async () => {
          if (await run(confirmation.action)) {
           setConfirmation(undefined);
           confirmation.after?.();
          }
         }}
        >
         {confirmation.label}
        </Button>
       </div>
      </AlertDialog.Content>
     </AlertDialog.Portal>
    </AlertDialog.Root>
   )}
  </section>
 );
}
