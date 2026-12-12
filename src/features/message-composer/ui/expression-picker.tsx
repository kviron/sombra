import {TooltipLabel} from '@/shared/ui/tooltip';
import '@/shared/ui/menu-material.css';
import {Input} from '@/shared/ui/input';
import {Smile, X} from 'lucide-react';
import {useRef} from 'react';
import {Popover} from 'radix-ui';
import type {ChatState, Group} from '@/shared/types';
import {ComposerIconButton} from '@/shared/ui/elements-composer';
import {OptionsSelect} from '@/shared/ui/select';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {StickerImage} from '@/entities/sticker';
import {useExpressionPicker} from '../model/use-expression-picker';
import type {SearchGifs} from '../model/use-gif-search';
import {GifPicker} from './gif-picker';
import './expression-picker.css';

/**
 * Панель только показывает: вкладка, поиск и набор приходят из модели среза.
 * Состояние не переживает смену переписки — компонент пересоздаётся по ключу канала.
 */
export function ExpressionPicker({
 state,
 onError,
 onEmoji,
 onSticker,
 onGif,
 searchGifs,
 disabled,
 group,
 onManage
}: {
 onEmoji: (emoji: string) => void;
 onSticker: (id: string) => Promise<void>;
 onGif?: (link: string) => Promise<void>;
 searchGifs?: SearchGifs;
 disabled: boolean;
 group?: Group;
 onManage: (scope: 'personal' | 'group') => void;
} & {state: ChatState; refresh: () => Promise<unknown>; onError: (message: string) => void}) {
 const model = useExpressionPicker({state, group, onEmoji, onSticker, onError, onManage});
 const {panel, busy, category, query, scope, activePack, filtered, actions} = model;
 const gifProvider = onGif ? state.gifProvider : undefined;
 const label = gifProvider ? 'Эмодзи, стикеры и GIF' : 'Эмодзи и стикеры';
 const controls = useRef<HTMLDivElement>(null);
 const composerAnchor = useRef<HTMLElement>(null);

 const localStickers = (
  <>
   {group && (
    <nav className="expression-tabs sticker-scopes flex gap-1" aria-label="Библиотека стикеров">
     <button type="button" aria-pressed={scope === 'personal'} onClick={() => actions.chooseScope('personal')}>
      Мои стикеры
     </button>
     <button type="button" aria-pressed={scope === 'group'} onClick={() => actions.chooseScope('group')}>
      Стикеры группы
     </button>
    </nav>
   )}
   {model.packsCount > 1 && (
    <OptionsSelect
     label="Набор стикеров"
     value={activePack}
     onValueChange={actions.setPack}
     options={model.packOptions}
    />
   )}
   {filtered.length ? (
    <div className="sticker-grid grid">
     {filtered.map(sticker => (
      <TooltipLabel content={sticker.name} key={sticker.id}>
       <button
        type="button"
        disabled={disabled || busy}
        aria-label={sticker.name}
        onClick={() => actions.send(sticker.id)}
       >
        <StickerImage sticker={sticker} />
       </button>
      </TooltipLabel>
     ))}
    </div>
   ) : (
    <p>Пока нет стикеров.</p>
   )}
   {model.manageVisible && (
    <button type="button" className="manage-stickers" onClick={actions.manage}>
     Управлять стикерами
    </button>
   )}
  </>
 );

 return (
  <Popover.Root
   open={!!panel}
   onOpenChange={open => {
    if (!open) actions.close();
   }}
  >
   <Popover.Anchor virtualRef={composerAnchor} />
   <div
    ref={node => {
     controls.current = node;
     composerAnchor.current = node?.closest<HTMLElement>('[data-slot="composer"]') ?? node;
    }}
    className="expression-control flex items-center gap-1.5"
   >
    <TooltipLabel content={label}>
     <ComposerIconButton
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={!!panel}
      disabled={disabled}
      onClick={() => actions.toggle(panel ?? 'emoji')}
     >
      <Smile size={16} />
     </ComposerIconButton>
    </TooltipLabel>
   </div>
   {panel && (
    <Popover.Portal>
     <Popover.Content
      side="top"
      align="end"
      sideOffset={12}
      collisionPadding={{top: 44, right: 12, bottom: 12, left: 12}}
      className="expression-panel sombra-menu-surface sombra-picker-material z-[150] p-3 shadow-lg"
      data-slot="expression-menu-content"
      aria-label={label}
      onInteractOutside={event => {
       if (event.target instanceof Node && controls.current?.contains(event.target)) event.preventDefault();
      }}
     >
      <Tabs
       value={panel}
       onValueChange={value => {
        if (['emoji', 'stickers', 'gifs', 'clips', 'memes'].includes(value)) actions.show(value as typeof panel);
       }}
       className="min-h-0 flex-1 flex-col gap-2.5"
      >
       <header>
        <TabsList className="w-full min-w-0" aria-label="Тип вложения">
         <TabsTrigger value="emoji">Эмодзи</TabsTrigger>
         <TabsTrigger value="stickers">Стикеры</TabsTrigger>
         {gifProvider && <TabsTrigger value="gifs">GIF</TabsTrigger>}
         {gifProvider?.kinds?.includes('clip') && <TabsTrigger value="clips">Клипы</TabsTrigger>}
         {gifProvider?.kinds?.includes('meme') && <TabsTrigger value="memes">Мемы</TabsTrigger>}
        </TabsList>
        <TooltipLabel content="Закрыть панель">
         <button type="button" aria-label="Закрыть панель" onClick={actions.close}>
          <X size={16} />
         </button>
        </TooltipLabel>
       </header>
       <TabsContent value={panel} className="expression-body m-0">
        {(panel === 'gifs' || panel === 'clips' || panel === 'memes') && gifProvider && onGif ? (
         <GifPicker
          key={panel}
          kind={panel === 'clips' ? 'clip' : panel === 'memes' ? 'meme' : 'gif'}
          provider={gifProvider}
          search={searchGifs}
          disabled={disabled || busy}
          onSelect={link => actions.sendGif(link, onGif)}
         />
        ) : panel === 'emoji' ? (
         <>
          <div className="expression-filters mb-2 grid grid-cols-[minmax(0,1fr)_auto] gap-[6px]">
           <Input
            aria-label="Поиск эмодзи"
            placeholder="Поиск эмодзи"
            value={query}
            onKeyDown={event => {
             if (event.key === 'Enter') event.preventDefault();
            }}
            onChange={event => actions.setQuery(event.target.value)}
           />
           <OptionsSelect
            label="Категория эмодзи"
            value={category}
            onValueChange={actions.chooseCategory}
            options={model.categoryOptions}
           />
          </div>
          <div className="emoji-grid grid" key={category}>
           {model.emojiItems.map(item => (
            <TooltipLabel content={item.name} key={item.id}>
             <button type="button" aria-label={item.name} onClick={() => actions.chooseEmoji(item.emoji)}>
              {item.emoji}
             </button>
            </TooltipLabel>
           ))}
          </div>
          {!model.emojiItems.length && <p>Эмодзи не найдены.</p>}
         </>
        ) : gifProvider?.kinds?.includes('sticker') && onGif ? (
         <Tabs defaultValue="local" className="sticker-sources">
          <TabsList className="w-full" aria-label="Источник стикеров">
           <TabsTrigger value="local">Наши</TabsTrigger>
           <TabsTrigger value="klipy">KLIPY</TabsTrigger>
          </TabsList>
          <TabsContent value="local" className="expression-body">
           {localStickers}
          </TabsContent>
          <TabsContent value="klipy" className="expression-body">
           <GifPicker
            kind="sticker"
            provider={gifProvider}
            search={searchGifs}
            disabled={disabled || busy}
            onSelect={link => actions.sendGif(link, onGif)}
           />
          </TabsContent>
         </Tabs>
        ) : (
         localStickers
        )}
       </TabsContent>
      </Tabs>
     </Popover.Content>
    </Popover.Portal>
   )}
  </Popover.Root>
 );
}
