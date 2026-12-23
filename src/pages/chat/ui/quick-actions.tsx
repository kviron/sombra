import {requestWallpaperRotationStep} from '@/entities/wallpaper';
import {useEffect, useState} from 'react';
import {Dialog} from 'radix-ui';
import {X, Search} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {useTransfers, clearTransfers} from '@/entities/message';
import {accountSections, highlightSetting} from '@/features/account-settings';
import type {Voice} from '@/features/voice-room';
import type {ChatStateModel} from '../model/use-chat-state';
import type {ChatNavigationModel} from '../model/use-chat-navigation';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import {chatNavigationActions} from '../model/chat-navigation';
import {dialogName} from '../model/chat-rules';
import {combination, shortcuts, useShortcuts, type Shortcut} from '../model/shortcuts';

function Transfers() {
 const rows = useTransfers();
 return (
  <div className="min-h-0 overflow-auto" aria-live="polite">
   {!rows.length ? (
    <p className="text-muted-foreground py-5 text-center">В этом сеансе ещё не передавали файлы</p>
   ) : (
    <>
     {rows.map(row => (
      <div key={row.id} className="grid gap-1 border-b py-3 wrap-anywhere">
       <strong>{row.name}</strong>
       <span className="text-muted-foreground">
        {row.direction} · {row.status}
       </span>
       {row.cancel && row.active && (
        <Button size="sm" variant="ghost" onClick={row.cancel}>
         Отменить загрузку файла
        </Button>
       )}
      </div>
     ))}
     <Button className="mt-3" variant="ghost" disabled={rows.every(row => row.active)} onClick={() => clearTransfers()}>
      Очистить завершённые
     </Button>
    </>
   )}
  </div>
 );
}

export function QuickActions({
 chat,
 nav,
 panels,
 call
}: {
 chat: ChatStateModel;
 nav: ChatNavigationModel;
 panels: ChatPanelsModel;
 call: Voice;
}) {
 const state = chat.state;
 const [mode, setMode] = useState<'search' | 'files'>();
 const [query, setQuery] = useState('');
 const [index, setIndex] = useState(0);
 const [retrying, setRetrying] = useState(false);
 const keys = useShortcuts();
 function search() {
  setMode('search');
  setQuery('');
  setIndex(0);
 }
 const actions: Record<Exclude<Shortcut, 'wallpaperPrevious' | 'wallpaperNext'>, () => void> = {
  search,
  files: () => setMode('files'),
  friends: () => nav.actions.openDialog('friends'),
  settings: () => panels.actions.openSettingsModal(),
  mic: call.toggleMic,
  deaf: call.toggleDeaf,
  share: () => {
   if (call.presenting) {
    void call.stopPresentation();
    return;
   }
   const control = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-presentation-control]')).find(
    el => el.offsetWidth && !el.disabled
   );
   if (control) control.click();
   else toast.info('Откройте голосовой канал для демонстрации экрана');
  }
 };
 useEffect(() => {
  function handle(e: KeyboardEvent) {
   if (
    !state ||
    e.defaultPrevented ||
    e.repeat ||
    e.isComposing ||
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"],[role="menu"]')).some(
     el => el.offsetWidth
    )
   )
    return;
   const combo = combination(e);
   if (!combo) return;
   const id = shortcuts.find(key => keys[key] === combo);
   if (!id) return;
   if (id === 'wallpaperPrevious' || id === 'wallpaperNext') {
    if (
     e
      .composedPath()
      .some(
       target =>
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]'))
      )
    )
     return;
    if (requestWallpaperRotationStep(id === 'wallpaperPrevious' ? -1 : 1)) e.preventDefault();
    return;
   }
   e.preventDefault();
   actions[id]();
  }
  window.addEventListener('keydown', handle);
  window.addEventListener('sombra:search', search);
  return () => {
   window.removeEventListener('keydown', handle);
   window.removeEventListener('sombra:search', search);
  };
 });
 useEffect(() => {
  if (mode === 'search') document.getElementById('quick-result-' + index)?.scrollIntoView({block: 'nearest'});
 }, [index, mode, query]);
 if (!state && !chat.disconnected) return null;
 const choices: {label: string; group: string; run: () => void}[] = [];
 const term = query.trim().toLowerCase();
 function add(label: string, group: string, run: () => void, keywords = '') {
  if ([label, group, keywords].join(' ').toLowerCase().includes(term)) choices.push({label, group, run});
 }
 if (mode === 'search' && state) {
  add('Друзья', 'Переход', actions.friends);
  add('Передача файлов', 'Загрузки', actions.files, 'скачать отправка вложения');
  add('Новый чат', 'Создать', () => panels.actions.openModal('dialog'));
  add('Новая группа', 'Создать', () => panels.actions.openModal('group'));
  add('Мастерская стикеров', 'Переход', chatNavigationActions.openWorkshop);
  if (call.room) {
   add('Микрофон', 'Переключить', actions.mic);
   add('Наушники', 'Переключить', actions.deaf);
   add('Демонстрация экрана', 'Переключить', actions.share);
  }
  for (const item of accountSections)
   if (item.id !== 'server' || state.features?.serverAdministration)
    add(
     item.label,
     'Настройки',
     () => {
      panels.actions.openSettings(item.id);
      highlightSetting(term);
     },
     item.keywords
    );
  for (const d of state.dialogs) add(dialogName(state, d), 'Чат', () => nav.actions.openDialog(d.id));
  for (const f of state.friends)
   if (f.accepted) {
    const id = f.from === state.me.id ? f.to : f.from;
    add(nav.userName(id), 'Контакт', () => void nav.actions.messageUser(id));
   }
  for (const g of state.groups) {
   add(g.name, 'Группа', () => nav.actions.openGroup(g.id));
   for (const c of g.channels) add(c.name, g.name, () => nav.actions.openGroup(g.id, c.id));
  }
 }
 function select(i: number) {
  const choice = choices[i];
  if (choice) {
   setMode(undefined);
   choice.run();
  }
 }
 return (
  <>
   {chat.disconnected && (
    <div
     role="status"
     className="bg-popover text-popover-foreground flex shrink-0 items-center justify-center gap-3 border-b px-3 py-1 text-sm"
    >
     Нет связи с сервером
     <Button
      size="sm"
      variant="secondary"
      disabled={retrying}
      onClick={() => {
       setRetrying(true);
       void chat.actions
        .refresh()
        .catch(() => toast.error('Сервер пока недоступен'))
        .finally(() => setRetrying(false));
      }}
     >
      {retrying ? 'Подключение…' : 'Повторить'}
     </Button>
    </div>
   )}
   <Dialog.Root
    open={!!mode}
    onOpenChange={open => {
     if (!open) setMode(undefined);
    }}
   >
    <Dialog.Portal>
     <DialogBackdrop className="z-[130]" />
     <DialogSurface
      aria-describedby={undefined}
      className="fixed top-1/2 left-1/2 z-[131] flex max-h-[85dvh] w-[min(520px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-2xl border p-4 text-sm"
     >
      <div className="flex shrink-0 items-center justify-between">
       <Dialog.Title className="text-lg font-semibold">
        {mode === 'files' ? 'Передача файлов' : 'Быстрый поиск'}
       </Dialog.Title>
       <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        className="-my-1 -mr-1"
        aria-label="Закрыть"
        onClick={() => setMode(undefined)}
       >
        <X />
       </Button>
      </div>
      {mode === 'files' ? (
       <Transfers />
      ) : (
       <>
        <div className="relative">
         <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
         <Input
          autoFocus
          className="pl-9"
          role="combobox"
          aria-expanded
          aria-controls="quick-results"
          aria-activedescendant={choices[index] ? 'quick-result-' + index : undefined}
          aria-label="Найти чат или действие"
          placeholder="Чаты, контакты, каналы, настройки…"
          value={query}
          onChange={e => {
           setQuery(e.target.value);
           setIndex(0);
          }}
          onKeyDown={e => {
           if (!choices.length || e.nativeEvent.isComposing) return;
           if (e.key === 'Enter') {
            e.preventDefault();
            select(index);
           }
           if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
           }
          }}
         />
        </div>
        <div id="quick-results" role="listbox" aria-label="Результаты" className="min-h-0 overflow-auto">
         {choices.map(({label, group}, i) => (
          <button
           type="button"
           tabIndex={-1}
           role="option"
           aria-selected={index === i}
           id={'quick-result-' + i}
           key={i}
           onPointerMove={() => setIndex(i)}
           onClick={() => select(i)}
           className="aria-selected:bg-accent flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left"
          >
           <span className="truncate">{label}</span>
           <span className="text-muted-foreground max-w-2/5 truncate text-xs">{group}</span>
          </button>
         ))}
        </div>
        {!choices.length && (
         <p role="status" className="py-4 text-center">
          Ничего не найдено
         </p>
        )}
       </>
      )}
     </DialogSurface>
    </Dialog.Portal>
   </Dialog.Root>
  </>
 );
}
