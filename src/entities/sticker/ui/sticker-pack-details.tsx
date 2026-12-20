import {stickerReferenceDragType} from '../model/sticker-reference-selection';
import {StickerDraftCard} from './sticker-draft-card';
import type {PackStickerDraft, StickerDraftEdit} from '../model/sticker-draft-store';
import {Fragment, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode} from 'react';
import {useStore} from 'zustand';
import {toast} from 'sonner';
import {
 ArrowRightLeft,
 ChevronDown,
 ChevronLeft,
 ChevronRight,
 Copy,
 Download,
 Image as ImageIcon,
 LayoutGrid,
 Pencil,
 Save,
 Plus,
 Trash2,
 X
} from 'lucide-react';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {Checkbox} from '@/shared/ui/checkbox';
import {
 DropdownMenu,
 DropdownMenuContent,
 DropdownMenuGroup,
 DropdownMenuItem,
 DropdownMenuRadioGroup,
 DropdownMenuRadioItem,
 DropdownMenuTrigger
} from '@/shared/ui/dropdown-menu';
import {EntityContextMenu} from '@/shared/ui/entity-context-menu';
import {Input} from '@/shared/ui/input';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {Separator} from '@/shared/ui/separator';
import {cn} from '@/shared/lib/utils';
import type {Sticker} from '@/shared/types';
import type {StickerTransferMode} from '@/shared/types/sticker-transfer';
import {stickerService} from '../model/services/sticker-service';
import {downloadSelectedStickers} from '../model/sticker-download';
import {editStickerPack, type StickerPackEdit} from '../model/sticker-library';
import {createStickerSelectionModel, stickerContextSelection} from '../model/sticker-selection';
import {useStickerPackActions} from '../model/use-sticker-pack-actions';
import {StickerPackActionDialogs} from './sticker-pack-action-dialogs';
import {StickerImage} from './sticker-image';
import {
 EmotionEditor,
 StickerConfirmationDialog,
 StickerItemPreview,
 StickerTransferDialog
} from './sticker-pack-dialogs';

const columnOptions = [
 {value: 3, label: '3 колонки'},
 {value: 5, label: '5 колонок'},
 {value: 7, label: '7 колонок'}
];

export type StickerGridSettings = {columns: number; onColumnsChange: (columns: number) => void};
export type StickerTransferOptions = {
 sourcePackId: string;
 targets: {id: string; name: string}[];
 canMove: boolean;
 refresh: (mode: StickerTransferMode) => Promise<unknown>;
};

type StickerMenuAction = NonNullable<ComponentProps<typeof EntityContextMenu>['actions']>[number];

const draftKey = (draft: PackStickerDraft) => JSON.stringify([draft.chatId, draft.turnId, draft.index]);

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
 headerAction,
 gridSettings,
 transfer,
 gifted = false,
 drafts = [],
 onSaveDraft,
 onDiscardDraft,
 onSetCover,
 onAttachReferences,
 personal,
 footer
}: {
 id?: string;
 title: string;
 items: Sticker[];
 badge: string;
 count?: number;
 onClose?: () => void;
 headerAction?: ReactNode;
 gridSettings?: StickerGridSettings;
 transfer?: StickerTransferOptions;
 gifted?: boolean;
 drafts?: readonly PackStickerDraft[];
 onAttachReferences?: (ids: string[]) => void;
 onSetCover?: (item: Sticker) => Promise<void>;
 onDiscardDraft?: (draft: PackStickerDraft) => Promise<void>;
 onSaveDraft?: (draft: PackStickerDraft, edit?: StickerDraftEdit) => Promise<void>;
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
 const [tab, setTab] = useState(items.length ? 'saved' : 'drafts');
 const showDrafts = !!onSaveDraft && !!gridSettings && tab === 'drafts';
 const [query, setQuery] = useState('');
 const [requestedPage, setPage] = useState(1);
 const [selecting, setSelecting] = useState(false);
 const [selection] = useState(createStickerSelectionModel);
 const selected = useStore(selection.store, state => state.selected);
 const [editingDraft, setEditingDraft] = useState<PackStickerDraft>();
 const [editor, setEditor] = useState<'new' | Sticker | null>(null);
 const [confirmation, setConfirmation] = useState<Confirmation>();
 const [transferRequest, setTransferRequest] = useState<{mode: StickerTransferMode; ids: string[]}>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const pending = useRef(false);
 const dialogTrigger = useRef<HTMLElement>(null);
 const confirmTrigger = useRef<HTMLElement>(null);
 const addButton = useRef<HTMLButtonElement>(null);
 const selectionButton = useRef<HTMLButtonElement>(null);
 const actionsButton = useRef<HTMLButtonElement>(null);
 const heading = useRef<HTMLHeadingElement>(null);
 const gridViewport = useRef<HTMLDivElement>(null);
 const columns = gridSettings?.columns;
 const cardClass = cn(cell, gridSettings && 'bg-muted dark:bg-card grid-cols-[minmax(0,1fr)]');
 const pageSize = columns ? columns * 3 : 12;
 const source = items[0];
 const packActions = useStickerPackActions({
  stickers: items,
  title,
  refresh: personal?.refresh,
  bot: personal?.bot,
  onRename: personal?.onRename
 });
 const pack = source?.pack;
 const installed = !!source?.packInstalled;
 const editable = !!(personal?.editing && source?.pack && source.packId && !installed);
 const key = query.trim().toLocaleLowerCase('ru');
 const visibleDrafts = (!gridSettings || showDrafts ? drafts : []).filter(item =>
  [item.name, ...(item.keywords ?? [])].some(value => value.toLocaleLowerCase('ru').includes(key))
 );
 const filtered = (showDrafts ? [] : items).filter(item =>
  [item.name, ...(item.keywords ?? [])].some(value => value.toLocaleLowerCase('ru').includes(key))
 );
 const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
 const page = Math.min(requestedPage, pages);
 const start = (page - 1) * pageSize;
 const visible = filtered.slice(start, start + pageSize);
 const selectableDrafts = visibleDrafts.filter(draft => !draft.locked);
 const selectedDrafts = showDrafts ? selectableDrafts.filter(draft => selected.has(draftKey(draft))) : [];
 const selectedItems = items.filter(item => selected.has(item.id));
 const selectionCount = showDrafts ? selectedDrafts.length : selectedItems.length;
 const selectedIds = selectedItems.map(item => item.id);
 const actionsBusy = busy || packActions.busy || personal?.legacyBusy;
 const pageSelection = visible.filter(item => selected.has(item.id)).length;
 const wholePackSelected = selectedIds.length === items.length && selectedIds.length > 0;

 useLayoutEffect(() => {
  if (gridViewport.current) gridViewport.current.scrollTop = 0;
 }, [key, page, columns, tab]);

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
  if (!personal || edit.type === 'rename') return Promise.resolve(false);
  const message = edit.type === 'save' && !edit.sticker ? 'Эмоция добавлена в набор.' : 'Эмоция сохранена.';
  return run(() => editStickerPack(source, edit, personal.refresh, personal.bot), message);
 }

 function restoreEditorFocus() {
  const trigger = dialogTrigger.current;
  (trigger?.isConnected && !trigger.matches(':disabled') ? trigger : (addButton.current ?? heading.current))?.focus({
   preventScroll: true
  });
 }

 function stickerTrigger(id: string) {
  const card = gridViewport.current?.querySelector<HTMLElement>(`[data-sticker-id="${CSS.escape(id)}"]`);
  return card instanceof HTMLLabelElement ? card.querySelector('button') : card;
 }

 function openStickerEditor(item: Sticker, trigger?: HTMLElement | null) {
  dialogTrigger.current = trigger ?? stickerTrigger(item.id) ?? null;
  setError('');
  setEditor(item);
 }

 function stickerActions(ids: string[], getTrigger: () => HTMLElement | null | undefined): StickerMenuAction[] {
  if (!ids.length || gifted) return [];
  const single = ids.length === 1 ? items.find(item => item.id === ids[0]) : undefined;
  const actions: StickerMenuAction[] = [
   {
    label: ids.length === 1 ? 'Скачать' : 'Скачать ZIP',
    icon: Download,
    disabled: actionsBusy,
    onSelect: () => {
     const targets = new Set(ids);
     void run(() =>
      downloadSelectedStickers(
       title,
       items.filter(item => targets.has(item.id))
      )
     );
    }
   }
  ];
  if (single && editable) {
   actions.push({
    label: 'Редактировать',
    icon: Pencil,
    disabled: actionsBusy,
    onSelect: () => openStickerEditor(single, getTrigger())
   });
  }
  if (onAttachReferences && ids.length) {
   actions.push({label: 'Прикрепить к запросу ИИ', icon: ImageIcon, onSelect: () => onAttachReferences(ids)});
  }
  if (single && onSetCover) {
   actions.push({
    label: 'Установить как превью набора',
    icon: ImageIcon,
    disabled: actionsBusy || single.packCover,
    onSelect: () => void run(() => onSetCover(single), 'Превью набора обновлено.')
   });
  }
  if (transfer?.targets.length) {
   actions.push({
    label: 'Копировать в набор…',
    icon: Copy,
    disabled: actionsBusy,
    onSelect: () => openTransfer('copy', ids, getTrigger())
   });
   if (transfer.canMove) {
    actions.push({
     label: 'Перенести в набор…',
     icon: ArrowRightLeft,
     disabled: actionsBusy,
     onSelect: () => openTransfer('move', ids, getTrigger())
    });
   }
  }
  if (editable || (single && personal && !installed)) {
   actions.push({
    label: ids.length === 1 ? 'Удалить' : 'Удалить выбранные',
    icon: Trash2,
    disabled: actionsBusy || (editable && ids.length >= items.length),
    separator: true,
    onSelect: () => {
     if (editable) askRemove(ids, getTrigger());
     else if (single) personal?.legacyRemove(single);
    }
   });
  }
  return actions;
 }

 function openTransfer(mode: StickerTransferMode, ids: string[], trigger?: HTMLElement | null) {
  dialogTrigger.current = trigger ?? null;
  setError('');
  setTransferRequest({mode, ids});
 }

 async function submitTransfer(targetPackId: string) {
  if (!transfer || !transferRequest) return;
  const {mode, ids} = transferRequest;
  let count = 0;
  const saved = await run(async () => {
   const result = await stickerService.transferItems({
    sourcePackId: transfer.sourcePackId,
    targetPackId,
    mode,
    stickers: ids
   });
   count = result.count;
   await transfer.refresh(mode);
   if (mode === 'move') selection.mark(ids, false);
  });
  if (saved) {
   setTransferRequest(undefined);
   toast.success(
    mode === 'move'
     ? `Перенесено стикеров: ${count}`
     : count
       ? `Скопировано стикеров: ${count}`
       : 'Эти стикеры уже есть в выбранном наборе.'
   );
  }
 }

 function openConfirmation(options: Confirmation, trigger: Element | null = document.activeElement) {
  confirmTrigger.current = trigger instanceof HTMLElement ? trigger : null;
  setError('');
  setConfirmation(options);
 }

 async function applyDrafts(action: (draft: PackStickerDraft) => Promise<void>) {
  let failures = 0;
  for (const draft of selectedDrafts) {
   try {
    await action(draft);
    selection.mark([draftKey(draft)], false);
   } catch {
    failures += 1;
   }
  }
  if (failures) throw new Error(`Не удалось обработать черновики: ${failures} из ${selectedDrafts.length}.`);
 }

 function askRemove(ids: string[], trigger?: HTMLElement | null) {
  if (!personal || !ids.length || ids.length >= items.length) return;
  const item = ids.length === 1 ? items.find(sticker => sticker.id === ids[0]) : undefined;
  const multiple = ids.length > 1;
  openConfirmation(
   {
    title: multiple ? 'Удалить выбранные эмоции?' : 'Удалить стикер?',
    description: item
     ? `«${item.name}» будет удалён из набора. Уже отправленные стикеры сохранятся в переписках.`
     : 'Уже отправленные стикеры сохранятся в переписках.',
    label: multiple ? `Удалить (${ids.length})` : 'Удалить',
    destructive: true,
    action: () => editStickerPack(source, {type: 'remove', stickers: ids}, personal.refresh, personal.bot),
    after: () => {
     setEditor(null);
     selection.mark(ids, false);
     setNotice(multiple ? 'Выбранные эмоции удалены.' : 'Эмоция удалена.');
    }
   },
   trigger
  );
 }

 const draftActions: StickerMenuAction[] = [
  ...(onSaveDraft
   ? [
      {
       label: 'Сохранить выбранные',
       icon: Save,
       disabled: actionsBusy,
       onSelect: () => void run(() => applyDrafts(onSaveDraft), 'Выбранные черновики сохранены.')
      }
     ]
   : []),
  ...(onDiscardDraft
   ? [
      {
       label: 'Удалить выбранные',
       icon: Trash2,
       disabled: actionsBusy,
       onSelect: () =>
        openConfirmation(
         {
          title: 'Удалить выбранные черновики?',
          description: `Будет удалено черновиков: ${selectedDrafts.length}.`,
          label: `Удалить (${selectedDrafts.length})`,
          destructive: true,
          action: () => applyDrafts(onDiscardDraft)
         },
         actionsButton.current
        )
      }
     ]
   : [])
 ];

 return (
  <Tabs
   value={tab}
   onValueChange={value => {
    setTab(value);
    setPage(1);
    selection.clear();
   }}
   asChild
  >
   <section
    id={id}
    aria-label={title}
    className={cn(
     'min-w-0 gap-4',
     gridSettings ? 'flex min-h-0 flex-1 flex-col [&>*]:shrink-0' : 'grid',
     onClose && 'settings-sticker-card rounded-xl border p-4'
    )}
   >
    <div className="flex items-start justify-between gap-2">
     <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center gap-2">
       <h3
        ref={heading}
        tabIndex={-1}
        className={cn(gridSettings && 'glass-paper-label', 'min-w-0 text-sm font-semibold wrap-anywhere')}
       >
        {title}
       </h3>
       {editable && (
        <Button
         type="button"
         variant="ghost"
         size="icon-xs"
         aria-label="Переименовать набор"
         disabled={busy || packActions.busy}
         onClick={event => {
          dialogTrigger.current = event.currentTarget;
          packActions.rename();
         }}
        >
         <Pencil />
        </Button>
       )}
       <Badge variant="secondary">{badge}</Badge>
      </div>
      <p className={cn(gridSettings && 'glass-paper-label w-fit', 'text-muted-foreground text-xs')}>{count} шт.</p>
     </div>
     {headerAction}
     {onClose && (
      <Button
       type="button"
       size="icon-sm"
       variant="ghost"
       aria-label="Свернуть набор"
       disabled={busy}
       onClick={onClose}
      >
       <X />
      </Button>
     )}
    </div>
    <div className="flex flex-wrap items-center gap-2">
     {gridSettings && onSaveDraft && (
      <TabsList aria-label="Стикеры набора">
       <TabsTrigger value="saved">Сохранённые</TabsTrigger>
       <TabsTrigger value="drafts">Черновики</TabsTrigger>
      </TabsList>
     )}
     <Input
      type="search"
      value={query}
      onChange={event => {
       setQuery(event.target.value);
       setPage(1);
       if (gridSettings) selection.clear();
      }}
      className="min-w-0 flex-1 basis-48"
      placeholder="Поиск по названию или слову"
      aria-label="Поиск по названию или ключевому слову"
     />
     {gridSettings && (
      <DropdownMenu>
       <DropdownMenuTrigger asChild>
        <Button
         type="button"
         size="icon"
         variant="outline"
         aria-label="Настроить сетку стикеров"
         title="Настроить сетку стикеров"
        >
         <LayoutGrid />
        </Button>
       </DropdownMenuTrigger>
       <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
         aria-label="Количество колонок"
         value={String(columns)}
         onValueChange={value => {
          setPage(1);
          gridSettings.onColumnsChange(Number(value));
         }}
        >
         {columnOptions.map(({value, label}) => (
          <DropdownMenuRadioItem key={value} value={String(value)}>
           {label}
          </DropdownMenuRadioItem>
         ))}
        </DropdownMenuRadioGroup>
       </DropdownMenuContent>
      </DropdownMenu>
     )}
     {editable && (
      <>
       {!gridSettings && (
        <Button
         ref={selectionButton}
         type="button"
         size="sm"
         variant="outline"
         aria-pressed={selecting}
         disabled={busy}
         onClick={() => {
          setSelecting(!selecting);
          selection.clear();
         }}
        >
         {selecting ? 'Завершить выбор' : 'Выбрать'}
        </Button>
       )}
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
          selection.mark(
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
    <TabsContent value={tab} asChild>
     <div
      ref={gridViewport}
      className={cn(gridSettings && 'min-h-0 flex-1 overflow-auto p-1')}
      tabIndex={gridSettings ? 0 : undefined}
      onKeyDown={event => {
       if (
        gridSettings &&
        !event.defaultPrevented &&
        event.key === 'Escape' &&
        (selectedItems.length || selectedDrafts.length) &&
        event.currentTarget.contains(event.target as Node)
       ) {
        event.stopPropagation();
        selection.clear();
       }
      }}
     >
      {visible.length || visibleDrafts.length ? (
       <div
        className={cn('grid gap-2', !columns && 'grid-cols-[repeat(auto-fill,minmax(min(100%,88px),1fr))]')}
        style={columns ? {gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`} : undefined}
       >
        {onSaveDraft &&
         visibleDrafts.map(draft => (
          <StickerDraftCard
           key={draftKey(draft)}
           disabled={busy || draft.locked}
           selected={selected.has(draftKey(draft))}
           contextActions={selectedDrafts.length > 1 && selected.has(draftKey(draft)) ? draftActions : undefined}
           onSelectedChange={
            showDrafts && !draft.locked ? checked => selection.mark([draftKey(draft)], checked) : undefined
           }
           onSelectCard={
            showDrafts
             ? event =>
                selection.select(
                 draftKey(draft),
                 event.shiftKey ? selectableDrafts.map(draftKey) : [],
                 event.shiftKey,
                 event.ctrlKey || event.metaKey
                )
             : undefined
           }
           draft={draft}
           onEdit={
            onDiscardDraft
             ? trigger => {
                dialogTrigger.current = trigger;
                setError('');
                setEditingDraft(draft);
               }
             : undefined
           }
           onSave={onSaveDraft}
           onDiscard={onDiscardDraft}
          />
         ))}
        {visible.map(item => {
         const contents = (
          <>
           <StickerImage
            sticker={item}
            className={gridSettings ? 'aspect-square size-auto w-full max-w-44' : 'size-12'}
           />
           <span className="w-full truncate text-xs" title={item.name}>
            {item.name}
           </span>
           {!gridSettings && !!item.keywords?.length && (
            <span className="text-muted-foreground w-full truncate text-[0.6875rem]" title={item.keywords.join(', ')}>
             {item.keywords[0]}
            </span>
           )}
          </>
         );
         const isSelected = selected.has(item.id);
         function renderCard() {
          if (gridSettings)
           return (
            <span className="relative grid min-w-0">
             <Button
              type="button"
              variant="outline"
              className={cn(
               cardClass,
               'hover:bg-accent dark:hover:bg-muted relative h-auto font-normal',
               isSelected && 'border-primary bg-accent dark:border-primary dark:bg-muted'
              )}
              data-sticker-id={item.id}
              aria-label={item.name}
              aria-pressed={isSelected}
              disabled={actionsBusy}
              onClick={event =>
               selection.select(
                item.id,
                event.shiftKey ? filtered.map(sticker => sticker.id) : [],
                event.shiftKey,
                event.ctrlKey || event.metaKey
               )
              }
              draggable={!!onAttachReferences}
              onDragStart={event => {
               if (!onAttachReferences) return;
               event.dataTransfer.effectAllowed = 'copy';
               event.dataTransfer.setData(
                stickerReferenceDragType,
                JSON.stringify({
                 packId: item.packId,
                 ids: stickerContextSelection(item.id, selectedIds)
                })
               );
              }}
              onDoubleClick={event => {
               if (!event.shiftKey && !event.ctrlKey && !event.metaKey) openStickerEditor(item, event.currentTarget);
              }}
              onKeyDown={event => {
               if (event.key === 'Enter') {
                event.preventDefault();
                openStickerEditor(item, event.currentTarget);
               }
              }}
             >
              {contents}
             </Button>
             <Checkbox
              className="bg-background absolute top-2 left-2 z-10"
              checked={isSelected}
              disabled={actionsBusy}
              onCheckedChange={checked => selection.mark([item.id], checked === true)}
              aria-label={`Выбрать «${item.name}»`}
             />
            </span>
           );
          if (selecting)
           return (
            <label
             key={item.id}
             data-sticker-id={item.id}
             className={cn(
              cardClass,
              'relative cursor-pointer',
              'hover:bg-muted/50',
              selected.has(item.id) && 'border-primary bg-muted/50'
             )}
            >
             <Checkbox
              className="absolute top-2 left-2 z-10"
              checked={selected.has(item.id)}
              aria-label={`Выбрать «${item.name}»`}
              disabled={busy}
              onCheckedChange={checked => selection.mark([item.id], checked === true)}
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
             className={cn(cardClass, 'h-auto font-normal')}
             aria-label={`Редактировать «${item.name}»`}
             data-sticker-id={item.id}
             aria-haspopup="dialog"
             disabled={busy}
             onClick={event => openStickerEditor(item, event.currentTarget)}
            >
             {contents}
            </Button>
           );
          return (
           <div key={item.id} className={cardClass}>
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
         }

         const card = renderCard();
         if (!gridSettings) return card;
         return (
          <EntityContextMenu
           key={item.id}
           actions={stickerActions(stickerContextSelection(item.id, selectedIds), () => stickerTrigger(item.id))}
          >
           {card}
          </EntityContextMenu>
         );
        })}
       </div>
      ) : (
       <p className="text-muted-foreground text-sm">
        {key
         ? 'Ничего не найдено. Попробуйте другое название или слово.'
         : showDrafts
           ? 'Пока нет черновиков.'
           : 'Пока нет сохранённых стикеров.'}
       </p>
      )}
     </div>
    </TabsContent>
    {pages > 1 && (
     <div
      className={cn(
       gridSettings && 'glass-paper glass-paper-tray',
       'flex flex-wrap items-center justify-between gap-2'
      )}
     >
      <p className="text-muted-foreground text-xs" aria-live="polite">
       {start + 1}–{Math.min(start + pageSize, filtered.length)} из {filtered.length}
      </p>
      <StickerPagination page={page} pages={pages} onPage={setPage} />
     </div>
    )}
    <Separator />
    <div
     className={cn(
      'flex flex-wrap items-center gap-2',
      gridSettings ? 'glass-paper glass-paper-tray' : 'justify-between'
     )}
    >
     {gridSettings && !gifted && (
      <>
       <DropdownMenu>
        <DropdownMenuTrigger asChild>
         <Button
          ref={actionsButton}
          type="button"
          variant="outline"
          size="sm"
          disabled={actionsBusy || !selectionCount}
         >
          Действия <ChevronDown data-icon="inline-end" />
         </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
         <DropdownMenuGroup>
          {(showDrafts ? draftActions : stickerActions(selectedIds, () => actionsButton.current)).map(
           ({label, icon: Icon, onSelect, disabled}) => (
            <DropdownMenuItem key={label} disabled={disabled} onSelect={onSelect}>
             {Icon && <Icon aria-hidden="true" />} {label}
            </DropdownMenuItem>
           )
          )}
         </DropdownMenuGroup>
        </DropdownMenuContent>
       </DropdownMenu>
       <span className="text-muted-foreground text-xs" aria-live="polite">
        {selectionCount > 0 && `Выбрано: ${selectionCount}`}
       </span>
      </>
     )}
     {personal && personal.catalog && source.packId && (
      <Button
       type="button"
       size="sm"
       variant="outline"
       disabled={busy || packActions.busy}
       onClick={event => {
        dialogTrigger.current = event.currentTarget;
        packActions.changePublication();
       }}
      >
       {installed ? 'Убрать из моих стикеров' : source.packPublic ? 'Снять с публикации' : 'Опубликовать набор'}
      </Button>
     )}
     {personal && !installed && pack && (
      <Button
       type="button"
       size="sm"
       variant="ghost"
       className="text-destructive ml-auto"
       disabled={busy || packActions.busy}
       onClick={event => {
        dialogTrigger.current = event.currentTarget;
        packActions.remove();
       }}
      >
       <Trash2 /> Удалить набор
      </Button>
     )}
     {footer}
    </div>
    {!confirmation && !editor && !editingDraft && !transferRequest && error && (
     <p role="alert" className="text-destructive text-sm">
      {error}
     </p>
    )}
    {notice && (
     <p role="status" className="text-muted-foreground text-sm">
      {notice}
     </p>
    )}
    <StickerPackActionDialogs title={title} actions={packActions} restoreFocus={restoreEditorFocus} />
    {editingDraft && onSaveDraft && (
     <EmotionEditor
      item={{
       id: draftKey(editingDraft),
       owner: '',
       name: editingDraft.name,
       keywords: editingDraft.keywords,
       image: editingDraft.image
      }}
      packTitle={title}
      mode="draft"
      busy={busy}
      error={error}
      onSave={(edit, publish) =>
       edit.type === 'save'
        ? run(() => onSaveDraft(editingDraft, {...edit, keepDraft: !publish}))
        : Promise.resolve(false)
      }
      onClose={() => {
       setEditingDraft(undefined);
       setError('');
      }}
      restoreFocus={restoreEditorFocus}
     />
    )}
    {editor &&
     (editor !== 'new' && !editable ? (
      <StickerItemPreview item={editor} onClose={() => setEditor(null)} restoreFocus={restoreEditorFocus} />
     ) : (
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
     ))}
    {transferRequest && transfer && (
     <StickerTransferDialog
      mode={transferRequest.mode}
      count={transferRequest.ids.length}
      targets={transfer.targets}
      busy={busy}
      error={error}
      onTransfer={targetId => void submitTransfer(targetId)}
      onClose={() => {
       setTransferRequest(undefined);
       setError('');
      }}
      restoreFocus={restoreEditorFocus}
     />
    )}
    {confirmation && (
     <StickerConfirmationDialog
      title={confirmation.title}
      description={confirmation.description}
      destructive={confirmation.destructive}
      label={confirmation.label}
      busy={busy}
      error={error}
      restoreFocus={() => {
       const trigger = confirmTrigger.current;
       (trigger?.isConnected && !trigger.matches(':disabled')
        ? trigger
        : (selectionButton.current ?? heading.current)
       )?.focus({preventScroll: true});
      }}
      onClose={() => {
       setConfirmation(undefined);
       setError('');
      }}
      onConfirm={() =>
       void run(confirmation.action).then(saved => {
        if (saved) {
         setConfirmation(undefined);
         confirmation.after?.();
        }
       })
      }
     />
    )}
   </section>
  </Tabs>
 );
}
