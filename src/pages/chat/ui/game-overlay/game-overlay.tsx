import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Gamepad2, Headphones, MessageCircle, X} from 'lucide-react';
import {DmHeaderIdentity} from '@/entities/conversation';
import {acceptStickerImageSnapshot, clearStickerImages, StickerImageTransport} from '@/entities/sticker';
import type {StickerImageResponse} from '@/shared/types';
import {DirectMessageToast, MESSAGE_NOTIFICATION_DURATION_MS} from '@/features/notifications/index.popup';
import {tauri} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {showOverlayParticipants} from '../../model/game-overlay-rules';
import {useGameOverlayWindow} from '../../model/use-game-overlay-window';
import {OverlayConversation, type OverlayDraft, type OverlayHistory} from './overlay-conversation';
import {OverlayVoiceControls, OverlayVoiceList} from './overlay-voice';
import {OverlayCursor} from './overlay-cursor';
import './game-overlay.css';

const emptyDraft: OverlayDraft = {text: ''};
const emptyHistory: OverlayHistory = {messages: [], hasMore: true};
const assistantTab = 'assistant';
const roomTab = 'room';

export function GameOverlay() {
 const {snapshot, status, notice, dismissNotice, error, request} = useGameOverlayWindow();
 const [actionError, setActionError] = useState('');
 const [selection, setSelection] = useState(assistantTab);
 const [drafts, setDrafts] = useState<Record<string, OverlayDraft>>({});
 const [histories, setHistories] = useState<Record<string, OverlayHistory>>({});
 const card = useRef<HTMLDivElement>(null);
 const account = snapshot?.state.me.id;
 const gameId = status?.game?.id;
 const interactive = status?.mode === 'interactive';
 const showParticipants = showOverlayParticipants(status?.mode, snapshot?.participantsOnlyWhenOpen ?? false);
 const room = snapshot?.channels.find(channel => channel.kind === 'room');
 const assistant = snapshot?.channels.find(channel => channel.kind === 'assistant');
 const selected = snapshot?.channels.find(channel => channel.id === snapshot.selected);
 const additional = selected && selected.kind !== 'room' && selected.kind !== 'assistant' ? selected : undefined;
 const active = selection === roomTab ? room : selection === assistantTab ? assistant : additional;
 const tab = selection !== roomTab && selection !== assistantTab && !additional ? assistantTab : selection;
 const game = status?.game;
 const stickerFetcher = useCallback(
  async (id: string, variant: 'original' | 'thumbnail') =>
   (await request({type: 'sticker-image', id, variant})) as StickerImageResponse,
  [request]
 );
 useLayoutEffect(() => {
  if (snapshot) acceptStickerImageSnapshot(snapshot.state);
  else clearStickerImages();
 }, [snapshot]);

 useEffect(() => {
  setDrafts({});
  setHistories({});
  setSelection(assistantTab);
  setActionError('');
 }, [account]);
 useEffect(() => {
  setDrafts(previous =>
   Object.fromEntries(
    Object.entries(previous).map(([id, draft]) => [
     id,
     draft.screenshot && draft.screenshot.game.id !== gameId ? {text: draft.text} : draft
    ])
   )
  );
 }, [gameId]);
 useEffect(() => {
  if (!interactive) return;
  const close = (event: KeyboardEvent) => {
   if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role=dialog][data-state=open]'))
    return;
   event.preventDefault();
   void tauri.commands.gameOverlay.close().catch(reason => setActionError(String(reason)));
  };
  window.addEventListener('keydown', close);
  return () => window.removeEventListener('keydown', close);
 }, [interactive]);

 useEffect(() => {
  if (!notice) return;
  const timer = window.setTimeout(() => dismissNotice(notice.target.message), MESSAGE_NOTIFICATION_DURATION_MS);
  return () => window.clearTimeout(timer);
 }, [notice, dismissNotice]);
 useEffect(() => {
  const element = card.current;
  if (!element || !notice || status?.mode !== 'passive') {
   void tauri.commands.gameOverlay.hitRegion(null).catch(() => {});
   return;
  }
  const resize = () => {
   const bounds = element.getBoundingClientRect();
   const {x, y, width, height} = bounds;
   void tauri.commands.gameOverlay.hitRegion({x, y, width, height}).catch(() => {});
  };
  const observer = new ResizeObserver(resize);
  observer.observe(element);
  window.addEventListener('resize', resize);
  resize();
  return () => {
   observer.disconnect();
   window.removeEventListener('resize', resize);
  };
 }, [notice, status?.mode]);

 const activeChannelId = active?.id;
 const updateDraft = useCallback(
  (draft: OverlayDraft) => {
   if (activeChannelId) setDrafts(previous => ({...previous, [activeChannelId]: draft}));
  },
  [activeChannelId]
 );

 async function openNotice() {
  if (!notice) return;
  try {
   const channelId = await request({type: 'open', target: notice.target});
   const known = snapshot?.channels.find(item => item.id === channelId);
   setSelection(known?.kind === 'room' ? roomTab : known?.kind === 'assistant' ? assistantTab : String(channelId));
   dismissNotice(notice.target.message);
   await tauri.commands.gameOverlay.open();
  } catch (reason) {
   setActionError(String(reason));
  }
 }

 return (
  <StickerImageTransport.Provider value={stickerFetcher}>
   <div className="game-overlay-layout" data-interactive={interactive}>
    {interactive && (
     <div className="game-overlay-top">
      <Gamepad2 size={16} />
      <span>{game?.name || 'Оверлей Sombra'}</span>
      <kbd>Esc</kbd>
     </div>
    )}
    {showParticipants && snapshot?.voice && room && (
     <OverlayVoiceList
      voice={snapshot.voice}
      state={snapshot.state}
      title={room.name}
      interactive={interactive}
      request={request}
      onError={setActionError}
     />
    )}
    {interactive && snapshot && (
     <section className="game-overlay-panel game-overlay-chat" aria-label="Игровой оверлей Sombra">
      <header className="flex min-w-0 items-center gap-2 border-b px-3 py-2">
       {active?.peer && snapshot.state.users.find(user => user.id === active.peer) ? (
        <DmHeaderIdentity user={snapshot.state.users.find(user => user.id === active.peer)!} />
       ) : (
        <>
         <Headphones size={17} className="text-primary shrink-0" />
         <strong className="min-w-0 truncate text-sm">{active?.name || 'Оверлей Sombra'}</strong>
        </>
       )}
      </header>
      <Tabs
       orientation="horizontal"
       value={tab}
       onValueChange={value => {
        setSelection(value);
        setActionError('');
       }}
       className="game-overlay-tabs"
      >
       <TabsList aria-label="Переписки">
        <TabsTrigger value={assistantTab}>
         <MessageCircle />
         Чат с Сомброй
        </TabsTrigger>
        <TabsTrigger value={roomTab}>
         <Headphones />
         Чат комнаты
        </TabsTrigger>
        {additional && (
         <TabsTrigger value={additional.id} title={additional.name}>
          <span className="truncate">{additional.name}</span>
         </TabsTrigger>
        )}
       </TabsList>
       <TabsContent key={active?.id || tab} value={tab}>
        {(actionError || error) && (
         <p className="text-destructive px-3 pb-2 text-xs" role="alert">
          {actionError || error}
         </p>
        )}
        {active ? (
         <OverlayConversation
          state={snapshot.state}
          channel={active}
          game={game}
          interactive={interactive}
          draft={drafts[active.id] || emptyDraft}
          setDraft={updateDraft}
          history={histories[active.id] || emptyHistory}
          setHistory={history => setHistories(previous => ({...previous, [active.id]: history}))}
          request={request}
         />
        ) : (
         <div className="text-muted-foreground flex min-h-32 flex-col items-center justify-center gap-2 p-4 text-sm">
          {tab === roomTab ? (
           'Вы не в голосовой комнате.'
          ) : (
           <Button
            size="sm"
            onClick={() => {
             void request({type: 'assistant'}).catch(reason => setActionError(String(reason)));
            }}
           >
            Открыть чат с Сомброй
           </Button>
          )}
         </div>
        )}
       </TabsContent>
      </Tabs>
     </section>
    )}
    {(interactive || snapshot?.voice) && (
     <div
      className="game-overlay-controls game-overlay-panel"
      role="group"
      aria-label="Управление оверлеем"
      hidden={!interactive}
     >
      {snapshot?.voice && (
       <OverlayVoiceControls
        key={snapshot.voice.room}
        voice={snapshot.voice}
        music={snapshot.music}
        interactive={interactive}
        request={request}
        onError={setActionError}
       />
      )}
      {interactive && (
       <Button
        variant="ghost"
        size="sm"
        aria-label="Закрыть оверлей"
        title="Закрыть оверлей"
        onClick={() => void tauri.commands.gameOverlay.close().catch(reason => setActionError(String(reason)))}
       >
        <X size={16} />
       </Button>
      )}
     </div>
    )}
    {notice && (
     <aside ref={card} className="game-overlay-notice" aria-label="Новое сообщение">
      <p role="status" className="sr-only">
       {notice.sender}: {notice.text}
      </p>
      <DirectMessageToast
       {...notice}
       onClose={() => dismissNotice(notice.target.message)}
       onOpen={() => void openNotice()}
      />
     </aside>
    )}
   </div>
   <OverlayCursor interactive={interactive} />
  </StickerImageTransport.Provider>
 );
}
