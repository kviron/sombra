import {
 NavigationSidebarHandle,
 NavigationSidebarPanel,
 NavigationSidebarSurface
} from '@/shared/ui/navigation-sidebar';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import type {UserChoice} from '@/shared/ui/user-choice-row';
import {queueStickerReferences} from '../model/sticker-reference-selection';
import {usePackStickerDrafts, type PackStickerDraft, type StickerDraftEdit} from '../model/sticker-draft-store';
import {Input} from '@/shared/ui/input';
import {SettingsField} from '@/shared/ui/settings-field';
import {cn} from '@/shared/lib/utils';
import {useId, useRef, useState, type MouseEvent, type ReactNode} from 'react';
import {Dialog} from 'radix-ui';
import type {PanelImperativeHandle} from 'react-resizable-panels';
import {Tabs, TabsList, TabsTrigger, TabsContent} from '@/shared/ui/tabs';
import {ScrollArea} from '@/shared/ui/scroll-area';
import {
 ArrowLeft,
 ChevronLeft,
 ChevronRight,
 PanelRightClose,
 PanelRightOpen,
 Plus,
 Sticker as StickerIcon,
 Upload,
 X
} from 'lucide-react';
import './sticker-catalog.css';
import {Button} from '@/shared/ui/button';
import {ResizableHandle, ResizablePanel, ResizablePanelGroup} from '@/shared/ui/resizable';
import type {Sticker} from '@/shared/types';
import {StickerImage} from './sticker-image';
import {StickerPackDetails, type StickerGridSettings, type StickerTransferOptions} from './sticker-pack-details';
import {StickerPackWorkspace} from './sticker-pack-workspace';
import {StickerPackContextMenu} from './sticker-pack-context-menu';
import {WorkshopPackCard, WorkshopPackSkeletons} from './workshop-pack-card';
import {WorkshopPackToolbar} from './workshop-pack-toolbar';
import {WorkshopPackImport} from './workshop-pack-import';
import {catalogPageSize} from '../model/sticker-catalog';
import {stickerService} from '../model/services/sticker-service';
import {useStickerLibrary} from '../model/use-sticker-library';
import {useStickerCatalog} from '../model/use-sticker-catalog';
import {useStickerPackPreview} from '../model/use-sticker-pack-preview';
import {
 catalogPackNote,
 libraryPackNote,
 matchesPackName,
 shouldPreviewSentSticker
} from '../model/sticker-library-rules';

/** Карточка набора: одна и та же кнопка в каталоге и summary в личной библиотеке. */
const tileClass = cn(
 'sticker-collection-tile',
 'grid w-full min-w-0 cursor-pointer gap-2 rounded-[12px] border border-border p-2 text-left',
 'bg-muted hover:border-ring',
 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
);

function StickerPackPreview({
 id,
 user,
 refresh,
 onClose,
 trigger,
 installed,
 gridSettings,
 transfer,
 onSetCover,
 inline
}: {
 id: string;
 user: string;
 refresh: () => Promise<unknown>;
 onClose: () => void;
 trigger: React.RefObject<HTMLButtonElement | null>;
 inline?: boolean;
 onSetCover?: (pack: string, sticker: string) => Promise<void>;
 installed?: boolean;
 gridSettings?: StickerGridSettings;
 transfer?: Omit<StickerTransferOptions, 'canMove'>;
}) {
 const {pack, error, busy, install} = useStickerPackPreview({id, refresh, onClose, keepOpen: inline});
 if (inline) {
  if (!pack)
   return error ? (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   ) : (
    <p role="status">Загрузка…</p>
   );
  const added = installed ?? pack.installed;
  return (
   <StickerPackDetails
    title={pack.name}
    items={pack.stickers}
    onSetCover={pack.owner === user && onSetCover ? item => onSetCover(pack.id, item.id) : undefined}
    count={pack.count}
    gridSettings={gridSettings}
    transfer={transfer && {...transfer, canMove: pack.owner === user}}
    gifted={pack.gifted}
    badge={pack.gifted ? 'Подарен' : pack.owner === user ? 'Ваш набор' : added ? 'Добавлен' : 'В каталоге'}
    footer={
     <>
      {pack.owner === user ? (
       <p className="text-muted-foreground text-xs">Управление набором доступно во вкладке «Мои».</p>
      ) : added ? (
       <p className="text-muted-foreground text-xs">Уже в ваших стикерах.</p>
      ) : (
       <Button size="sm" type="button" disabled={busy} onClick={install}>
        <Plus /> Добавить в мои стикеры
       </Button>
      )}
      {error && (
       <p className="text-destructive text-sm" role="alert">
        {error}
       </p>
      )}
     </>
    }
   />
  );
 }
 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open) onClose();
   }}
  >
   <Dialog.Portal>
    <DialogBackdrop className="sticker-preview-overlay z-[140]" />
    <DialogSurface
     className="sticker-preview-dialog border-glass-line text-popover-foreground fixed top-1/2 left-1/2 z-[141] grid max-h-[calc(100vh_-_32px)] w-[min(420px,calc(100vw_-_32px))] [transform:translate(-50%,-50%)] gap-4 overflow-auto rounded-2xl border p-4 shadow-lg"
     aria-describedby={undefined}
     onCloseAutoFocus={event => {
      event.preventDefault();
      trigger.current?.focus({preventScroll: true});
     }}
    >
     <header className="flex items-center justify-between gap-3">
      <Dialog.Title>{pack?.name || 'Набор стикеров'}</Dialog.Title>
      <Dialog.Close asChild>
       <Button size="icon-sm" variant="ghost" aria-label="Закрыть">
        <X />
       </Button>
      </Dialog.Close>
     </header>
     {error && <p role="alert">{error}</p>}
     {!pack && !error && <p role="status">Загрузка…</p>}
     {pack && (
      <>
       <div className="sticker-grid grid max-h-[220px] grid-cols-[repeat(3,1fr)] gap-2 overflow-auto">
        {pack.stickers.map(sticker => (
         <StickerImage key={sticker.id} sticker={sticker} />
        ))}
       </div>
       {pack.owner === user ? (
        <p>Ваш набор</p>
       ) : pack.installed ? (
        <p role="status">Набор уже добавлен</p>
       ) : (
        <Button className="justify-self-start" type="button" disabled={busy} onClick={() => void install()}>
         Добавить в мои стикеры
        </Button>
       )}
      </>
     )}
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}

export function SentSticker({
 sticker,
 user,
 catalog,
 refresh
}: {
 sticker: Sticker;
 user: string;
 catalog?: boolean;
 refresh: () => Promise<unknown>;
}) {
 // Открыт ли предпросмотр набора — состояние одного стикера, поэтому остаётся в интерфейсе.
 const [open, setOpen] = useState(false),
  trigger = useRef<HTMLButtonElement>(null);
 const id = sticker.packId;
 if (!id || !shouldPreviewSentSticker(sticker, user, catalog))
  return <StickerImage className="sent-sticker my-2 size-[144px]" sticker={sticker} original />;
 return (
  <>
   <button
    ref={trigger}
    type="button"
    className="sent-sticker-preview inline-block cursor-pointer rounded-[var(--radius)] border-0 bg-none p-0 hover:bg-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ring)]"
    aria-label={`Открыть набор «${sticker.pack}»`}
    onClick={() => setOpen(true)}
   >
    <StickerImage className="sent-sticker my-2 size-[144px]" sticker={sticker} original />
   </button>
   {open && (
    <StickerPackPreview
     key={id}
     user={user}
     id={id}
     refresh={refresh}
     trigger={trigger}
     onClose={() => setOpen(false)}
    />
   )}
  </>
 );
}

function PackArt({stickers, single}: {stickers: Sticker[]; single?: boolean}) {
 return (
  <span
   className="sticker-collection-art bg-muted text-muted-foreground grid min-h-[72px] auto-cols-[minmax(0,1fr)] grid-flow-col place-items-center gap-1 rounded-[8px] p-2"
   aria-hidden="true"
  >
   {stickers.length ? (
    stickers
     .slice(0, single ? 1 : 4)
     .map(sticker => <StickerImage className="h-14 w-full" key={sticker.id} sticker={sticker} />)
   ) : (
    <StickerIcon />
   )}
  </span>
 );
}

function PublicStickerCatalog({
 user,
 refresh,
 settingsLayout,
 onAdd,
 onOpenInline,
 inlinePackId,
 query,
 ownedPacks,
 editingSupported,
 sharingRecipients
}: {
 user: string;
 refresh: () => Promise<unknown>;
 settingsLayout?: boolean;
 onAdd?: () => void;
 onOpenInline?: (id: string, refresh: () => Promise<unknown>) => void;
 inlinePackId?: string;
 query?: string;
 ownedPacks?: [string, Sticker[]][];
 editingSupported?: boolean;
 sharingRecipients?: readonly UserChoice[];
}) {
 const {packs, next, offset, busy, error, preview, actions} = useStickerCatalog({
  user,
  refresh,
  paged: settingsLayout,
  query
 });
 const trigger = useRef<HTMLButtonElement | null>(null);
 return (
  <section
   aria-label="Публичные наборы"
   className="public-sticker-catalog grid w-full min-w-0 justify-items-start gap-3"
  >
   {error && <p role="alert">{error}</p>}
   {busy && (onOpenInline ? <WorkshopPackSkeletons /> : <p role="status">Загрузка…</p>)}
   {!packs.length && !busy && !error && (
    <p className="glass-paper-label text-muted-foreground text-sm">
     {query ? 'Наборы не найдены.' : 'Пока нет опубликованных наборов.'}
    </p>
   )}
   {!(onOpenInline && (busy || error)) && (
    <div
     className={cn(
      'grid w-full min-w-0 items-start gap-2',
      onOpenInline ? 'grid-cols-2' : 'grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))]'
     )}
    >
     {packs.map(pack => {
      if (onOpenInline) {
       const card = (
        <WorkshopPackCard
         key={pack.id}
         name={pack.name}
         count={pack.count}
         cover={pack.cover ?? pack.stickers[0]}
         variant={inlinePackId === pack.id ? 'secondary' : 'outline'}
         aria-pressed={inlinePackId === pack.id}
         onClick={event => {
          trigger.current = event.currentTarget;
          onOpenInline(pack.id, () => actions.refreshInstalled(pack.id));
         }}
        />
       );
       if (pack.owner !== user) {
        return (
         <StickerPackContextMenu
          key={pack.id}
          publicPack={pack}
          busy={busy}
          refresh={() => actions.refreshInstalled(pack.id, !pack.installed)}
         >
          {card}
         </StickerPackContextMenu>
        );
       }
       const owned = ownedPacks?.find(([id]) => id === pack.id)?.[1];
       return owned ? (
        <StickerPackContextMenu
         key={pack.id}
         stickers={owned}
         recipients={sharingRecipients}
         editing={editingSupported}
         catalog
         busy={busy}
         refresh={async () => {
          await refresh();
          actions.retry();
         }}
        >
         {card}
        </StickerPackContextMenu>
       ) : (
        card
       );
      }
      return (
       <Button
        key={pack.id}
        type="button"
        variant={preview === pack.id ? 'secondary' : 'outline'}
        className="grid h-auto min-w-0 justify-stretch p-2 text-left whitespace-normal"
        aria-haspopup="dialog"
        disabled={settingsLayout && busy}
        onClick={event => {
         trigger.current = event.currentTarget;
         actions.openPreview(pack.id);
        }}
       >
        <PackArt stickers={pack.stickers} single={settingsLayout} />
        <span className="sticker-collection-label">
         <strong className="block text-sm [overflow-wrap:anywhere]">{pack.name}</strong>
         <small className="text-muted-foreground block text-xs [overflow-wrap:anywhere]">
          {catalogPackNote(pack, user)}
         </small>
        </span>
       </Button>
      );
     })}
    </div>
   )}
   {error ? (
    <Button size="sm" variant="outline" onClick={actions.retry}>
     Повторить
    </Button>
   ) : query ? null : settingsLayout ? (
    (next !== null || offset > 0) && (
     <nav aria-label="Страницы общего каталога" className="flex items-center gap-2">
      <Button
       type="button"
       variant="outline"
       size="icon-sm"
       aria-label="Предыдущая страница каталога"
       disabled={busy || offset === 0}
       onClick={actions.previousPage}
      >
       <ChevronLeft />
      </Button>
      <span aria-live="polite" className="text-muted-foreground text-xs">
       Страница {Math.floor(offset / catalogPageSize) + 1}
      </span>
      <Button
       type="button"
       variant="outline"
       size="icon-sm"
       aria-label="Следующая страница каталога"
       disabled={busy || next === null}
       onClick={() => {
        actions.closePreview();
        actions.nextPage();
       }}
      >
       <ChevronRight />
      </Button>
     </nav>
    )
   ) : (
    next !== null && (
     <Button size="sm" variant="outline" disabled={busy} onClick={actions.nextPage}>
      Ещё наборы
     </Button>
    )
   )}
   {!onOpenInline &&
    preview &&
    (settingsLayout && onAdd ? (
     <StickerPackWorkspace
      title="Общий каталог"
      packs={packs}
      selected={preview}
      onSelect={actions.openPreview}
      onAdd={() => {
       actions.closePreview();
       onAdd();
      }}
      onClose={actions.closePreview}
      restoreFocus={() => trigger.current?.focus({preventScroll: true})}
     >
      <StickerPackPreview
       key={preview}
       id={preview}
       user={user}
       inline
       trigger={trigger}
       onClose={actions.closePreview}
       refresh={() => actions.refreshInstalled(preview)}
      />
     </StickerPackWorkspace>
    ) : (
     <StickerPackPreview
      key={preview}
      id={preview}
      user={user}
      trigger={trigger}
      onClose={actions.closePreview}
      refresh={() => actions.refreshInstalled(preview)}
     />
    ))}
  </section>
 );
}

type LibraryProps = {
 bot?: string;
 stickers: Sticker[];
 user: string;
 group?: string;
 catalog?: boolean;
 settingsLayout?: boolean;
 workshop?: boolean;
 workshopSidebar?: {navigation: ReactNode; footer: ReactNode};
 loading?: boolean;
 coverSupported?: boolean;
 editingSupported?: boolean;
 transferSupported?: boolean;
 sharingRecipients?: readonly UserChoice[];
 refresh: () => Promise<unknown>;
 initialAiPackId?: string;
 generatingPackIds?: readonly string[];
 draftPacks?: readonly UserChoice[];
 renderPackAgent?: (packId: string | undefined, onStarted: (id: string) => void, packName?: string) => ReactNode;
 onDiscardDraft?: (packId: string, draft: PackStickerDraft) => Promise<void>;
 onSaveDraft?: (packId: string, draft: PackStickerDraft, edit?: StickerDraftEdit) => Promise<void>;
};

/** Компонент только показывает: наборы, прогресс и удаление приходят из модели среза. */
export function StickerLibrary({
 bot,
 stickers,
 user,
 group,
 catalog,
 settingsLayout,
 workshop = false,
 workshopSidebar,
 loading = false,
 coverSupported,
 editingSupported,
 transferSupported,
 sharingRecipients,
 refresh,
 generatingPackIds = [],
 draftPacks = [],
 onSaveDraft,
 onDiscardDraft,
 initialAiPackId,
 renderPackAgent
}: LibraryProps) {
 const {name, progress, error, busy, confirm, tab, adding, packs, actions} = useStickerLibrary({
  bot,
  stickers,
  user,
  group,
  refresh
 });
 const settingsWorkspace = !!settingsLayout && !bot && !group;
 const addTrigger = useRef<HTMLButtonElement>(null);
 const packTrigger = useRef<HTMLButtonElement>(null);
 const archivePicker = useRef<HTMLInputElement>(null);
 const [chosen, setChosen] = useState<File[]>([]);
 const [search, setSearch] = useState('');
 const [columns, setColumns] = useState(7);
 const gridSettings = workshop ? {columns, onColumnsChange: setColumns} : undefined;
 const query = search.trim().toLowerCase();
 const packPanelId = useId();
 const aiPanelId = useId();
 const aiOpenButton = useRef<HTMLButtonElement>(null);
 const aiCloseButton = useRef<HTMLButtonElement>(null);
 const aiResizePanel = useRef<PanelImperativeHandle>(null);
 const aiSidebarWidth = useRef<number>(undefined);
 const [aiSidebarOpen, setAiSidebarOpen] = useState(true);
 const [compactEditor, setCompactEditor] = useState(false);

 function setAiOpen(open: boolean) {
  const panel = aiResizePanel.current;
  if (open) {
   if (aiSidebarWidth.current) panel?.resize(aiSidebarWidth.current);
   else panel?.expand();
  } else {
   aiSidebarWidth.current = panel?.getSize().inPixels;
   panel?.collapse();
  }
  setAiSidebarOpen(open);
  requestAnimationFrame(() => (open ? aiCloseButton : aiOpenButton).current?.focus({preventScroll: true}));
 }
 const [catalogRevision, setCatalogRevision] = useState(0);
 const [catalogPreview, setCatalogPreview] = useState<{id: string; refresh: () => Promise<unknown>}>();
 const [selection, setSelection] = useState<{key: string; openAi?: boolean} | {title: string} | null>(() =>
  initialAiPackId ? {key: initialAiPackId, openAi: true} : null
 );

 function openImport() {
  if (adding) return;
  setCatalogPreview(undefined);
  setChosen([]);
  if (workshop) {
   actions.setName('');
   setAiSidebarOpen(!compactEditor);
  }
  actions.beginImport();
 }

 async function uploadPack(files = chosen) {
  const pack = await actions.upload(files);
  if (!pack) return;
  setChosen([]);
  setSelection({title: pack});
  actions.backToPacks();
  if (!settingsWorkspace) requestAnimationFrame(() => addTrigger.current?.focus({preventScroll: true}));
 }

 function closeWorkspace() {
  setSelection(null);
  setChosen([]);
  actions.backToPacks();
 }

 const importForm = (
  <>
   <SettingsField
    label="Название набора"
    htmlFor={`${packPanelId}-name`}
    control={
     <Input
      id={`${packPanelId}-name`}
      value={name}
      maxLength={60}
      disabled={busy}
      onChange={event => actions.setName(event.target.value)}
      placeholder="Подставится из имени файла"
     />
    }
   />
   {settingsLayout ? (
    <div className="grid gap-2 rounded-lg border border-dashed p-4">
     <input
      hidden
      ref={archivePicker}
      type="file"
      accept=".zip,image/png,image/webp"
      multiple
      disabled={busy}
      onChange={event => {
       const files = Array.from(event.target.files ?? []);
       event.target.value = '';
       if (files.length) setChosen(files);
      }}
     />
     <p className="text-muted-foreground text-xs wrap-anywhere">
      {chosen.length === 1
       ? chosen[0].name
       : chosen.length
         ? `Файлов: ${chosen.length}`
         : 'Один ZIP-архив или изображения PNG и WebP.'}
     </p>
     <Button
      type="button"
      variant="outline"
      className="justify-self-start"
      disabled={busy}
      onClick={() => archivePicker.current?.click()}
     >
      <Upload /> {chosen.length ? 'Заменить файлы' : 'Выбрать файлы'}
     </Button>
    </div>
   ) : (
    <label
     className={cn(
      'sticker-upload border-border relative flex cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed p-3 text-[12px]',
      'mt-3'
     )}
    >
     <Upload size={18} aria-hidden="true" />
     Импортировать ZIP или изображения
     <Input
      type="file"
      accept=".zip,image/png,image/webp"
      multiple
      disabled={busy}
      onChange={event => {
       const files = Array.from(event.target.files || []);
       event.target.value = '';
       void actions.upload(files);
      }}
     />
    </label>
   )}
  </>
 );
 const feedback = (
  <>
   {progress && <p role="status">{progress}</p>}
   {error && <p role="alert">{error}</p>}
  </>
 );
 const visiblePacks = query
  ? packs.filter(([, items]) => matchesPackName(items[0].pack || 'Без набора', query))
  : packs;
 const packColumns = workshop
  ? 'grid min-w-0 grid-cols-2 gap-2'
  : 'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] items-start gap-3';
 const activePack =
  packs.find(
   ([key, items]) =>
    selection &&
    ('key' in selection ? key === selection.key : items[0].owner === user && items[0].pack === selection.title)
  ) ?? (!workshop && settingsWorkspace && selection ? packs[0] : undefined);
 const selectedPack = activePack?.[0];
 function packLabel(items: Sticker[]) {
  const source = items[0];
  return (
   <>
    <PackArt stickers={items} single={settingsWorkspace} />
    <span className="sticker-collection-label">
     <strong className="block text-sm wrap-anywhere">{source.pack || 'Без набора'}</strong>
     <small className="text-muted-foreground block text-xs wrap-anywhere">
      {libraryPackNote(items.length, source, !!source.packInstalled)}
     </small>
    </span>
   </>
  );
 }
 function packContents(key: string, items: Sticker[]) {
  const source = items[0];
  const pack = source.pack || '';
  const added = !group && !!source.packInstalled;
  const renderSticker = (sticker: Sticker) => (
   <div key={sticker.id} className="sticker-library-item grid justify-items-center">
    <StickerImage sticker={sticker} />
    {!added && (
     <Button
      type="button"
      size="xs"
      variant="ghost"
      aria-label={`Удалить стикер «${sticker.name}»`}
      disabled={busy}
      onClick={() => actions.remove(pack, sticker)}
     >
      Удалить
     </Button>
    )}
   </div>
  );
  const packActions = (
   <>
    {!group && catalog && source.packId && (
     <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => actions.changePack(source)}>
      {added ? 'Убрать из моих стикеров' : source.packPublic ? 'Снять с публикации' : 'Опубликовать'}
     </Button>
    )}
    {!added &&
     pack &&
     (confirm === key ? (
      <div className="sticker-remove-actions flex flex-wrap gap-2">
       <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={actions.cancelRemove}>
        Отмена
       </Button>
       <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => actions.remove(pack)}>
        Подтвердить удаление
       </Button>
      </div>
     ) : (
      <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => actions.askRemove(key)}>
       Удалить набор
      </Button>
     ))}
   </>
  );
  return (
   <>
    <div className="sticker-grid grid max-h-[220px] grid-cols-[repeat(3,1fr)] gap-2 overflow-auto">
     {items.map(renderSticker)}
    </div>
    {packActions}
   </>
  );
 }
 const source = activePack?.[1][0];
 async function setCover(packId: string, stickerId: string) {
  await stickerService.setPackCover(packId, stickerId);
  await refresh();
  setCatalogRevision(revision => revision + 1);
 }
 function transferOptions(sourcePackId?: string): Omit<StickerTransferOptions, 'canMove'> | undefined {
  if (!workshop || !transferSupported || !sourcePackId) return;
  return {
   sourcePackId,
   targets: packs.flatMap(([id, items]) =>
    id !== sourcePackId && items[0].packId && items[0].owner === user && !items[0].packInstalled
     ? [{id, name: items[0].pack || 'Без набора'}]
     : []
   ),
   refresh: async mode => {
    await refresh();
    setCatalogRevision(revision => revision + 1);
    if (mode === 'move') setCatalogPreview(undefined);
   }
  };
 }
 const transfer = transferOptions(source?.packId);
 const aiTarget =
  source?.owner === user && !source.packInstalled && source.packId
   ? {packId: source.packId, name: source.pack || ''}
   : undefined;
 const draftPack =
  !adding && !activePack && selection && 'key' in selection
   ? draftPacks.find(pack => pack.id === selection.key)
   : undefined;
 const agentPackId = adding ? undefined : (draftPack?.id ?? aiTarget?.packId);
 const drafts = usePackStickerDrafts(user, agentPackId);
 const discardDraft =
  agentPackId && onDiscardDraft ? (draft: PackStickerDraft) => onDiscardDraft(agentPackId, draft) : undefined;
 const saveDraft =
  agentPackId && onSaveDraft
   ? (draft: PackStickerDraft, edit?: StickerDraftEdit) => onSaveDraft(agentPackId, draft, edit)
   : undefined;
 const aiContent =
  (adding || agentPackId) &&
  renderPackAgent?.(
   agentPackId,
   id => {
    setSelection({key: id});
    actions.backToPacks();
    void refresh();
   },
   adding ? name.trim() : undefined
  );
 const openAiButton = workshop && aiContent && !aiSidebarOpen && (
  <Button
   ref={aiOpenButton}
   type="button"
   variant="outline"
   size="sm"
   aria-controls={aiPanelId}
   aria-expanded={false}
   onClick={() => setAiOpen(true)}
  >
   <PanelRightOpen data-icon="inline-start" /> Чат с ИИ
  </Button>
 );
 const packDetails = activePack && (
  <StickerPackDetails
   key={activePack[0]}
   id={packPanelId}
   title={activePack[1][0].pack || 'Без набора'}
   gifted={source?.packGifted}
   badge={
    source?.packGifted
     ? 'Подарен'
     : activePack[1][0].packInstalled
       ? 'Добавлен'
       : activePack[1][0].packPublic
         ? 'Опубликован'
         : 'Личный'
   }
   items={activePack[1]}
   onAttachReferences={
    workshop && agentPackId && aiContent
     ? ids => {
        setAiOpen(true);
        queueStickerReferences(agentPackId, ids);
       }
     : undefined
   }
   onSetCover={
    coverSupported && source?.owner === user && !source.packInstalled
     ? item => setCover(activePack[0], item.id)
     : undefined
   }
   drafts={drafts}
   onSaveDraft={saveDraft}
   onDiscardDraft={discardDraft}
   gridSettings={gridSettings}
   headerAction={openAiButton}
   transfer={transfer && {...transfer, canMove: source?.owner === user && !source.packInstalled}}
   personal={{
    bot,
    catalog,
    editing: editingSupported,
    refresh,
    legacyBusy: busy,
    onRename: () => setSelection({key: activePack[0]}),
    legacyRemove: sticker => actions.remove(sticker.pack ?? '', sticker)
   }}
   onClose={
    settingsWorkspace
     ? undefined
     : () => {
        setSelection(null);
        packTrigger.current?.focus({preventScroll: true});
       }
   }
  />
 );
 const workspaceContent = adding ? (
  workshop ? (
   <WorkshopPackImport busy={busy} onFiles={files => void uploadPack(files)} feedback={feedback} />
  ) : (
   <div className="sticker-collection-import grid gap-4">
    <h3 className="text-sm font-semibold">Импорт набора</h3>
    {importForm}
    {feedback}
    <Button
     type="button"
     className="justify-self-start"
     disabled={busy || !chosen.length}
     onClick={() => void uploadPack()}
    >
     Импортировать набор
    </Button>
   </div>
  )
 ) : (
  (packDetails ??
  (draftPack && (
   <StickerPackDetails
    key={draftPack.id}
    id={packPanelId}
    title={draftPack.name}
    badge="Черновик"
    items={[]}
    drafts={drafts}
    onSaveDraft={saveDraft}
    onDiscardDraft={discardDraft}
    gridSettings={gridSettings}
    headerAction={openAiButton}
   />
  )) ?? <p className="glass-paper-label text-muted-foreground text-sm">Пока нет личных наборов.</p>)
 );
 const packList = settingsLayout ? (
  <div className="grid gap-4">
   <div className={packColumns}>
    {workshop &&
     draftPacks
      .filter(pack => matchesPackName(pack.name, query) && !packs.some(([key]) => key === pack.id))
      .map(pack => (
       <WorkshopPackCard
        key={pack.id}
        name={pack.name}
        generating={generatingPackIds.includes(pack.id)}
        count={0}
        draft
        variant={draftPack?.id === pack.id ? 'secondary' : 'outline'}
        aria-pressed={draftPack?.id === pack.id}
        onClick={() => {
         actions.backToPacks();
         setCatalogPreview(undefined);
         if (compactEditor) setAiOpen(false);
         setSelection({key: pack.id});
        }}
       />
      ))}
    {visiblePacks.map(([key, items]) => {
     const variant = key === selectedPack && !(workshop && adding) ? 'secondary' : 'outline';
     function openPack(event: MouseEvent<HTMLButtonElement>) {
      packTrigger.current = event.currentTarget;
      actions.cancelRemove();
      setCatalogPreview(undefined);
      if (workshop && adding) {
       actions.backToPacks();
       setChosen([]);
      }
      if (compactEditor) setAiOpen(false);
      setSelection(!settingsWorkspace && key === selectedPack ? null : {key});
     }
     const card = workshop ? (
      <WorkshopPackCard
       name={items[0].pack || 'Без набора'}
       count={items.length}
       generating={generatingPackIds.includes(key)}
       cover={items.find(item => item.packCover) ?? items[0]}
       variant={variant}
       aria-pressed={!adding && key === selectedPack}
       onClick={openPack}
      />
     ) : (
      <Button
       key={key}
       type="button"
       variant={variant}
       className="grid h-auto min-w-0 justify-stretch p-2 text-left whitespace-normal"
       aria-haspopup={settingsWorkspace ? 'menu' : undefined}
       aria-expanded={settingsWorkspace ? undefined : key === selectedPack}
       aria-controls={!settingsWorkspace && key === selectedPack ? packPanelId : undefined}
       onClick={openPack}
      >
       {packLabel(items)}
      </Button>
     );
     return settingsWorkspace ? (
      <StickerPackContextMenu
       key={key}
       stickers={items}
       recipients={sharingRecipients}
       editing={editingSupported}
       catalog={catalog}
       busy={busy}
       refresh={refresh}
      >
       {card}
      </StickerPackContextMenu>
     ) : (
      card
     );
    })}
   </div>
   {!settingsWorkspace && packDetails}
  </div>
 ) : (
  <div className={group ? undefined : packColumns}>
   {packs.map(([key, items]) => (
    <details
     key={key}
     className="sticker-pack group open:border-border m-0 min-w-0 rounded-none border-0 bg-transparent p-0 open:col-span-full open:rounded-[12px] open:border open:p-2"
    >
     {group ? (
      <summary>
       {items[0].pack || 'Без набора'} · {items.length}
      </summary>
     ) : (
      <summary className={cn(tileClass, 'group-open:border-ring group-open:bg-accent')}>{packLabel(items)}</summary>
     )}
     {packContents(key, items)}
    </details>
   ))}
  </div>
 );
 if (group)
  return (
   <section className="sticker-library">
    {importForm}
    {feedback}
    {!packs.length && <p>Пока нет стикеров.</p>}
    {packList}
   </section>
  );
 const editorTabs =
  !workshop && aiContent
   ? {
      key: adding ? 'new' : (aiTarget?.packId ?? 'pack'),
      defaultValue: agentPackId && selection && 'key' in selection && selection.openAi ? 'ai' : 'pack',
      list: (
       <TabsList aria-label="Редактор стикерпака" className="shrink-0">
        <TabsTrigger value="pack">{adding ? 'Импорт' : 'Стикеры'}</TabsTrigger>
        <TabsTrigger value="ai">Создать через ИИ</TabsTrigger>
       </TabsList>
      )
     }
   : undefined;
 const editor = editorTabs ? (
  <>
   <TabsContent value="pack">{workspaceContent}</TabsContent>
   <TabsContent value="ai" data-full-height className="sticker-workspace-ai data-[state=inactive]:hidden">
    {aiContent}
   </TabsContent>
  </>
 ) : (
  workspaceContent
 );
 const library = (
  <>
   {adding && !settingsWorkspace ? (
    <div className="sticker-collection-import grid gap-3">
     {settingsLayout && <h2 className="text-sm font-semibold">Добавить свой набор</h2>}
     {importForm}
     {feedback}
     <div className="flex flex-wrap items-center justify-between gap-2">
      <Button
       type="button"
       variant="ghost"
       disabled={busy}
       onClick={() => {
        actions.backToPacks();
        setChosen([]);
        requestAnimationFrame(() => addTrigger.current?.focus());
       }}
      >
       <ArrowLeft />
       Назад к наборам
      </Button>
      {settingsLayout && (
       <Button type="button" disabled={busy || !chosen.length} onClick={() => void uploadPack()}>
        Импортировать набор
       </Button>
      )}
     </div>
    </div>
   ) : (
    <Tabs
     value={tab}
     onValueChange={next => {
      actions.setTab(next);
      if (settingsLayout) setSelection(null);
      setCatalogPreview(undefined);
     }}
    >
     {workshop && (
      <header className="mb-4 grid gap-3">
       <div className="flex min-w-0 items-center justify-between gap-2">
        <h1 className="glass-paper-label min-w-0 truncate text-base font-semibold">Стикеры</h1>
        {catalog && (
         <TabsList aria-label="Коллекция стикеров" className="ml-auto h-7 shrink-0">
          <TabsTrigger value="library" className="text-xs">
           Мои
          </TabsTrigger>
          <TabsTrigger value="catalog" className="text-xs">
           Каталог
          </TabsTrigger>
         </TabsList>
        )}
       </div>
       <WorkshopPackToolbar query={search} onQueryChange={setSearch}>
        <Button
         ref={addTrigger}
         type="button"
         size="sm"
         className="min-w-0"
         disabled={busy || loading}
         onClick={() => {
          packTrigger.current = null;
          openImport();
         }}
        >
         <Plus data-icon="inline-start" /> <span className="truncate">Создать стикерпак</span>
        </Button>
       </WorkshopPackToolbar>
      </header>
     )}
     {!settingsWorkspace && (
      <div className="sticker-collection-toolbar mb-6 flex flex-wrap items-center justify-between gap-3 border-b pb-4">
       <div className="flex items-start gap-2">
        <StickerIcon aria-hidden="true" className="text-muted-foreground size-4" />
        <div>
         <strong>Свой набор</strong>
         <p className="text-muted-foreground text-xs">Загрузите ZIP-архив или изображения.</p>
        </div>
       </div>
       <Button ref={addTrigger} type="button" variant="outline" disabled={busy} onClick={openImport}>
        <Plus /> Добавить свой набор
       </Button>
      </div>
     )}
     {!bot && !workshop && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
       <TabsList aria-label="Коллекция стикеров">
        <TabsTrigger value="library">Личное</TabsTrigger>
        <TabsTrigger value="catalog">Общее</TabsTrigger>
       </TabsList>
       {settingsWorkspace && (
        <Button
         ref={addTrigger}
         type="button"
         variant="outline"
         size="sm"
         aria-haspopup="dialog"
         onClick={() => {
          packTrigger.current = null;
          openImport();
         }}
        >
         <Plus /> Добавить стикерпак
        </Button>
       )}
      </div>
     )}
     <TabsContent value="library" className="sticker-collection-panel">
      {loading ? (
       <WorkshopPackSkeletons />
      ) : (
       <>
        {(!workshop || !adding) && feedback}
        {settingsLayout && !editingSupported && packs.length > 0 && (
         <p className="text-muted-foreground mb-3 text-xs">
          Редактирование стикеров доступно после обновления сервера.
         </p>
        )}
        {!query && !packs.length && !draftPacks.length && (
         <div className="grid gap-2 rounded-lg border p-4">
          <p className="glass-paper-label text-muted-foreground text-sm">Пока нет личных наборов.</p>
          {catalog && (
           <Button
            type="button"
            size="sm"
            variant="outline"
            className="justify-self-start"
            onClick={() => actions.setTab('catalog')}
           >
            Перейти в общий каталог
           </Button>
          )}
         </div>
        )}
        {query && !visiblePacks.length && !draftPacks.some(pack => matchesPackName(pack.name, query)) ? (
         <p className="glass-paper-label text-muted-foreground text-sm">Наборы не найдены.</p>
        ) : (
         packList
        )}
       </>
      )}
     </TabsContent>
     <TabsContent value="catalog" className="sticker-collection-panel">
      {catalog ? (
       <PublicStickerCatalog
        key={`${user}:${catalogRevision}`}
        user={user}
        refresh={refresh}
        settingsLayout={settingsWorkspace}
        inlinePackId={catalogPreview?.id}
        query={workshop ? query : undefined}
        ownedPacks={workshop ? packs : undefined}
        editingSupported={editingSupported}
        sharingRecipients={sharingRecipients}
        onOpenInline={
         workshop
          ? (id, refresh) => {
             actions.backToPacks();
             setChosen([]);
             setSelection(null);
             setCatalogPreview({id, refresh});
            }
          : undefined
        }
        onAdd={() => {
         packTrigger.current = null;
         openImport();
        }}
       />
      ) : (
       <p className="glass-paper-label sticker-collection-empty text-muted-foreground text-sm">
        Этот сервер пока не поддерживает общий каталог стикеров.
       </p>
      )}
     </TabsContent>
    </Tabs>
   )}
  </>
 );
 const editorOpen = adding || selection !== null;
 if (workshop) {
  return (
   <ResizablePanelGroup
    orientation="horizontal"
    className="sticker-workshop-layout min-h-0 min-w-0 flex-1"
    style={{height: 'auto'}}
   >
    <NavigationSidebarPanel
     id="sticker-packs"
     navigation={workshopSidebar?.navigation}
     footer={workshopSidebar?.footer}
    >
     <NavigationSidebarSurface
      aria-label="Мастерская стикеров"
      data-workshop-surface="packs"
      className="sticker-library sticker-collection overflow-auto p-3 sm:p-4"
     >
      {library}
     </NavigationSidebarSurface>
    </NavigationSidebarPanel>
    <NavigationSidebarHandle aria-label="Ширина списка стикерпаков" />
    <ResizablePanel id="sticker-editor" minSize="40%" onResize={({inPixels}) => setCompactEditor(inPixels <= 700)}>
     <div className="sticker-workshop-editor flex h-full min-h-0 min-w-0 flex-col gap-2 p-2">
      {adding && !catalogPreview && (
       <header className="sticker-workshop-inset grid shrink-0 gap-2 rounded-2xl border p-4">
        <div className="flex flex-wrap items-center gap-2">
         <h2 className="mr-auto text-sm font-semibold">Новый набор</h2>
         {openAiButton}
         <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={closeWorkspace}>
          Отмена
         </Button>
        </div>
        <label htmlFor={packPanelId} className="text-sm font-medium">
         Название набора
        </label>
        <Input
         id={packPanelId}
         value={name}
         maxLength={60}
         disabled={busy}
         onChange={event => actions.setName(event.target.value)}
         placeholder="Например, «Вечерние коты»"
        />
        <p className="text-muted-foreground text-xs">
         {aiContent ? 'Для чата с ИИ укажите название. ' : ''}При импорте можно оставить поле пустым.
        </p>
       </header>
      )}
      <ResizablePanelGroup orientation="horizontal" className="relative min-h-0 min-w-0 flex-1">
       <ResizablePanel id="sticker-editor-content" style={{overflow: 'visible'}}>
        <section
         aria-label="Редактор стикерпаков"
         data-workshop-surface="editor"
         className="sticker-workshop-editor-content sticker-workshop-surface glass-panel border-glass-line flex h-full min-h-0 min-w-0 flex-col overflow-auto rounded-2xl border p-4 shadow-sm sm:p-6"
        >
         {catalogPreview ? (
          <StickerPackPreview
           key={catalogPreview.id}
           id={catalogPreview.id}
           user={user}
           inline
           onSetCover={coverSupported ? setCover : undefined}
           trigger={packTrigger}
           gridSettings={gridSettings}
           transfer={transferOptions(catalogPreview.id)}
           installed={packs.some(([id, items]) => id === catalogPreview.id && items[0].packInstalled)}
           onClose={() => setCatalogPreview(undefined)}
           refresh={catalogPreview.refresh}
          />
         ) : editorOpen ? (
          workspaceContent
         ) : (
          !loading && (
           <div className="m-auto flex max-w-sm flex-col items-center gap-3 text-center">
            <StickerIcon className="text-primary size-10" aria-hidden="true" />
            <h2 className="glass-paper-label text-lg font-semibold">
             {tab === 'catalog' ? 'Каталог стикеров' : 'Мастерская стикеров'}
            </h2>
            <p className="glass-paper-label text-muted-foreground text-sm">
             {tab === 'catalog'
              ? 'Здесь можно посмотреть стикеры из общих наборов перед добавлением.'
              : packs.length || draftPacks.length
                ? 'Откройте набор из списка слева или создайте новый.'
                : 'Соберите свой первый набор из изображений или ZIP-архива.'}
            </p>
            <Button type="button" onClick={openImport} disabled={busy}>
             <Plus />
             Новый набор
            </Button>
           </div>
          )
         )}
        </section>
       </ResizablePanel>
       {editorOpen && !catalogPreview && aiContent && (
        <>
         <ResizableHandle
          aria-label="Ширина чата с ИИ"
          disabled={!aiSidebarOpen || compactEditor}
          className={cn(
           'sticker-workshop-divider z-[2] w-2 bg-transparent',
           (!aiSidebarOpen || compactEditor) && 'invisible w-0'
          )}
         />
         <ResizablePanel
          id="sticker-workshop-ai-panel"
          style={{overflow: 'visible'}}
          panelRef={aiResizePanel}
          collapsible
          collapsedSize="0%"
          defaultSize={aiSidebarOpen ? '360px' : '0%'}
          minSize="36%"
          maxSize="55%"
          groupResizeBehavior="preserve-pixel-size"
          onResize={({asPercentage}, _id, previous) => {
           if (!previous) return;
           if (asPercentage === 0 && previous.inPixels > 0) aiSidebarWidth.current = previous.inPixels;
           setAiSidebarOpen(asPercentage > 0);
          }}
         >
          <aside
           id={aiPanelId}
           key={agentPackId ?? 'new'}
           aria-label="Чат с ИИ"
           hidden={!aiSidebarOpen}
           data-workshop-surface="ai"
           className="sticker-workshop-ai sticker-workshop-surface glass-panel glass-paper-pane border-glass-line relative z-[1] h-full min-h-0 min-w-0 flex-col rounded-2xl border shadow-sm"
          >
           <header className="glass-paper border-glass-line flex shrink-0 items-center justify-between gap-2 rounded-t-2xl border-b px-3 py-2">
            <h2 className="text-sm font-semibold">Чат с ИИ</h2>
            <Button
             ref={aiCloseButton}
             type="button"
             variant="ghost"
             size={compactEditor ? 'sm' : 'icon-sm'}
             aria-controls={aiPanelId}
             aria-expanded="true"
             aria-label="Свернуть чат с ИИ"
             title="Свернуть чат с ИИ"
             onClick={() => setAiOpen(false)}
            >
             <PanelRightClose />
             {compactEditor && <span>{adding ? 'К импорту' : 'К набору'}</span>}
            </Button>
           </header>
           <div className="flex min-h-0 flex-1 flex-col overflow-auto p-3">{aiContent}</div>
          </aside>
         </ResizablePanel>
        </>
       )}
      </ResizablePanelGroup>
     </div>
    </ResizablePanel>
   </ResizablePanelGroup>
  );
 }
 return (
  <section className="sticker-library sticker-collection">
   {library}
   {settingsWorkspace && editorOpen && (
    <StickerPackWorkspace
     title="Редактор стикерпаков"
     tabs={editorTabs}
     packs={packs.map(([id, items]) => ({id, name: items[0].pack || 'Без набора'}))}
     selected={adding ? null : selectedPack}
     busy={busy}
     onSelect={key => {
      setSelection({key});
      setChosen([]);
      actions.backToPacks();
      actions.cancelRemove();
     }}
     onAdd={openImport}
     onClose={closeWorkspace}
     restoreFocus={() => {
      const opener = packTrigger.current;
      (opener?.isConnected ? opener : addTrigger.current)?.focus({preventScroll: true});
     }}
    >
     {editor}
    </StickerPackWorkspace>
   )}
  </section>
 );
}

export function StickerCollectionModal({
 open,
 onOpenChange,
 ...props
}: Omit<LibraryProps, 'group'> & {open: boolean; onOpenChange: (open: boolean) => void}) {
 const opener = useRef<HTMLElement | null>(null);
 return (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
   <Dialog.Portal>
    <DialogBackdrop className="sticker-collection-overlay fixed inset-0 z-[130]" />
    <DialogSurface
     className="sticker-collection-modal border-glass-line text-foreground fixed top-1/2 left-1/2 z-[131] w-[min(820px,calc(100vw_-_32px))] [transform:translate(-50%,-50%)] overflow-hidden rounded-2xl border shadow-lg [--sticker-modal-inset:64px]"
     onOpenAutoFocus={() => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
     }}
     onCloseAutoFocus={event => {
      if (opener.current?.isConnected) {
       event.preventDefault();
       opener.current.focus({preventScroll: true});
      }
     }}
    >
     <ScrollArea viewportClassName="max-h-[calc(100dvh_-_var(--sticker-modal-inset)_-_2px)] overscroll-contain">
      <div className="sticker-collection-frame grid gap-5 p-6">
       <header className="flex items-center justify-between gap-3">
        <div>
         <Dialog.Title>Коллекция стикеров</Dialog.Title>
         <Dialog.Description className="text-muted-foreground mt-1.5 mb-0 text-sm">
          Управляйте личными наборами и находите новые в общем каталоге.
         </Dialog.Description>
        </div>
        <Dialog.Close asChild>
         <Button type="button" variant="ghost" size="icon-lg" aria-label="Закрыть коллекцию стикеров">
          <X />
         </Button>
        </Dialog.Close>
       </header>
       <StickerLibrary key={props.user} {...props} />
      </div>
     </ScrollArea>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
