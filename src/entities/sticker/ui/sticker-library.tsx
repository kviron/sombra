import {Input} from '@/shared/ui/input';
import {SettingsField} from '@/shared/ui/settings-field';
import {cn} from '@/shared/lib/utils';
import {useId, useRef, useState, type ReactNode} from 'react';
import {Dialog} from 'radix-ui';
import {Tabs, TabsList, TabsTrigger, TabsContent} from '@/shared/ui/tabs';
import {ScrollArea} from '@/shared/ui/scroll-area';
import {ArrowLeft, ChevronLeft, ChevronRight, Plus, Sticker as StickerIcon, Upload, X} from 'lucide-react';
import './sticker-catalog.css';
import {Button} from '@/shared/ui/button';
import type {Sticker} from '@/shared/types';
import {StickerImage} from './sticker-image';
import {StickerPackDetails} from './sticker-pack-details';
import {StickerPackWorkspace} from './sticker-pack-workspace';
import {catalogPageSize} from '../model/sticker-catalog';
import {useStickerLibrary} from '../model/use-sticker-library';
import {useStickerCatalog} from '../model/use-sticker-catalog';
import {useStickerPackPreview} from '../model/use-sticker-pack-preview';
import {catalogPackNote, libraryPackNote, shouldPreviewSentSticker} from '../model/sticker-library-rules';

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
 inline
}: {
 id: string;
 user: string;
 refresh: () => Promise<unknown>;
 onClose: () => void;
 trigger: React.RefObject<HTMLButtonElement | null>;
 inline?: boolean;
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
  return (
   <StickerPackDetails
    title={pack.name}
    items={pack.stickers}
    count={pack.count}
    badge={pack.owner === user ? 'Ваш набор' : pack.installed ? 'Добавлен' : 'В каталоге'}
    footer={
     <>
      {pack.owner === user ? (
       <p className="text-muted-foreground text-xs">Управление набором доступно во вкладке «Личное».</p>
      ) : pack.installed ? (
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
    <Dialog.Overlay className="sticker-preview-overlay bg-muted fixed inset-0 z-[140]" />
    <Dialog.Content
     className="sticker-preview-dialog fixed top-1/2 left-1/2 z-[141] grid max-h-[calc(100vh_-_32px)] w-[min(420px,calc(100vw_-_32px))] [transform:translate(-50%,-50%)] gap-4 overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--popover)] p-4 text-[var(--popover-foreground)] [box-shadow:0_12px_48px_#0007]"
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
    </Dialog.Content>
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
 onAdd
}: {
 user: string;
 refresh: () => Promise<unknown>;
 settingsLayout?: boolean;
 onAdd?: () => void;
}) {
 const {packs, next, offset, busy, error, preview, actions} = useStickerCatalog({user, refresh, paged: settingsLayout});
 const trigger = useRef<HTMLButtonElement | null>(null);
 return (
  <section
   aria-label="Публичные наборы"
   className="public-sticker-catalog grid w-full min-w-0 justify-items-start gap-3"
  >
   {error && <p role="alert">{error}</p>}
   {busy && <p role="status">Загрузка…</p>}
   {!packs.length && !busy && !error && (
    <p className="text-muted-foreground text-sm">Пока нет опубликованных наборов.</p>
   )}
   <div className="grid w-full min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] items-start gap-3">
    {packs.map(pack => (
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
    ))}
   </div>
   {error ? (
    <Button size="sm" variant="outline" onClick={actions.retry}>
     Повторить
    </Button>
   ) : settingsLayout ? (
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
   {preview &&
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
 editingSupported?: boolean;
 refresh: () => Promise<unknown>;
 initialAiPackId?: string;
 renderPackAgent?: (packId: string) => ReactNode;
 renderAiDrafts?: (
  target: {packId: string; name: string} | null,
  onSaved: (pack: string) => Promise<void>
 ) => ReactNode;
};

/** Компонент только показывает: наборы, прогресс и удаление приходят из модели среза. */
export function StickerLibrary({
 bot,
 stickers,
 user,
 group,
 catalog,
 settingsLayout,
 editingSupported,
 refresh,
 renderAiDrafts,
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
 const packPanelId = useId();
 const [selection, setSelection] = useState<{key: string; openAi?: boolean} | {title: string} | null>(() =>
  initialAiPackId ? {key: initialAiPackId, openAi: true} : null
 );

 function openImport() {
  if (adding) return;
  setChosen([]);
  actions.beginImport();
 }

 async function uploadPack() {
  const pack = await actions.upload(chosen);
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
 const packColumns = 'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] items-start gap-3';
 const activePack =
  packs.find(
   ([key, items]) =>
    selection &&
    ('key' in selection ? key === selection.key : items[0].owner === user && items[0].pack === selection.title)
  ) ?? (settingsWorkspace && selection ? packs[0] : undefined);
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
 const aiTarget =
  source?.owner === user && !source.packInstalled && source.packId
   ? {packId: source.packId, name: source.pack || ''}
   : undefined;
 const packDetails = activePack && (
  <StickerPackDetails
   key={activePack[0]}
   id={packPanelId}
   title={activePack[1][0].pack || 'Без набора'}
   badge={activePack[1][0].packInstalled ? 'Добавлен' : activePack[1][0].packPublic ? 'Опубликован' : 'Личный'}
   items={activePack[1]}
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
 const workspaceAiTarget = adding ? null : aiTarget;
 const packAgent = workspaceAiTarget && renderPackAgent?.(workspaceAiTarget.packId);
 const workspaceContent = adding ? (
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
 ) : (
  (packDetails ?? <p className="text-muted-foreground text-sm">Пока нет личных наборов.</p>)
 );
 const packList = settingsLayout ? (
  <div className="grid gap-4">
   <div className={packColumns}>
    {packs.map(([key, items]) => (
     <Button
      key={key}
      type="button"
      variant={key === selectedPack ? 'secondary' : 'outline'}
      className="grid h-auto min-w-0 justify-stretch p-2 text-left whitespace-normal"
      aria-haspopup={settingsWorkspace ? 'dialog' : undefined}
      aria-expanded={settingsWorkspace ? undefined : key === selectedPack}
      aria-controls={!settingsWorkspace && key === selectedPack ? packPanelId : undefined}
      onClick={event => {
       packTrigger.current = event.currentTarget;
       actions.cancelRemove();
       setSelection(!settingsWorkspace && key === selectedPack ? null : {key});
      }}
     >
      {packLabel(items)}
     </Button>
    ))}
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
 return (
  <section className="sticker-library sticker-collection">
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
     }}
    >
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
     {!bot && (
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
      {feedback}
      {settingsLayout && !editingSupported && packs.length > 0 && (
       <p className="text-muted-foreground mb-3 text-xs">Редактирование стикеров доступно после обновления сервера.</p>
      )}
      {!packs.length && (
       <div className="grid gap-2 rounded-lg border p-4">
        <p className="text-muted-foreground text-sm">Пока нет личных наборов.</p>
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
      {packList}
     </TabsContent>
     <TabsContent value="catalog" className="sticker-collection-panel">
      {catalog ? (
       <PublicStickerCatalog
        key={user}
        user={user}
        refresh={refresh}
        settingsLayout={settingsWorkspace}
        onAdd={() => {
         packTrigger.current = null;
         openImport();
        }}
       />
      ) : (
       <p className="sticker-collection-empty text-muted-foreground text-sm">
        Этот сервер пока не поддерживает общий каталог стикеров.
       </p>
      )}
     </TabsContent>
    </Tabs>
   )}
   {settingsWorkspace && (adding || selection !== null) && (
    <StickerPackWorkspace
     title="Редактор стикерпаков"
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
     {workspaceAiTarget !== undefined && (packAgent || renderAiDrafts) ? (
      <Tabs
       key={adding ? 'new' : aiTarget?.packId}
       className={packAgent ? 'sticker-workspace-tabs' : undefined}
       defaultValue={packAgent && selection && 'key' in selection && selection.openAi ? 'ai' : 'pack'}
      >
       <TabsList aria-label="Редактор стикерпака">
        <TabsTrigger value="pack">{adding ? 'Импорт' : 'Стикеры'}</TabsTrigger>
        <TabsTrigger value="ai">Создать через ИИ</TabsTrigger>
       </TabsList>
       <TabsContent value="pack">{workspaceContent}</TabsContent>
       <TabsContent
        value="ai"
        forceMount={packAgent ? undefined : true}
        className="sticker-workspace-ai data-[state=inactive]:hidden"
       >
        {packAgent ||
         renderAiDrafts?.(workspaceAiTarget, async pack => {
          await refresh();
          if (adding) {
           setSelection({title: pack});
           actions.backToPacks();
          }
         })}
       </TabsContent>
      </Tabs>
     ) : (
      workspaceContent
     )}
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
    <Dialog.Overlay className="sticker-collection-overlay fixed inset-0 z-[130]" />
    <Dialog.Content
     className="sticker-collection-modal border-border bg-card text-foreground fixed top-1/2 left-1/2 z-[131] w-[min(820px,calc(100vw_-_32px))] [transform:translate(-50%,-50%)] overflow-hidden rounded-[16px] border [box-shadow:0_20px_60px_#080a1080] [--sticker-modal-inset:64px]"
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
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
