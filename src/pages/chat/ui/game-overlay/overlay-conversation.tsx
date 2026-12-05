import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowUp, Gamepad2, Image} from 'lucide-react';
import {
 AssistantComposer,
 AttachmentDraftPreview,
 ExpressionPicker,
 attachmentSelectionError,
 readAttachment,
 type DraftAttachment
} from '@/features/message-composer';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {AttachmentDropZone} from '@/shared/ui/attachment-drop-zone';
import {ComposerIconButton, ComposerSendButton} from '@/shared/ui/elements-composer';
import {MessageGroup} from '@/shared/ui/message';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {tauri} from '@/shared/api';
import type {ChatMessage, ChatState, MessagesPage} from '@/shared/types';
import type {GameActivity, OverlayChannel} from '@/shared/types/game-overlay';
import type {GifItem, MediaKind} from '@/shared/types/gifs';
import type {OverlayRequest} from '../../model/use-game-overlay-window';
import {OverlayMessage} from './overlay-message';

export type OverlayHistory = {messages: ChatMessage[]; hasMore: boolean};
export type OverlayDraft = {text: string; file?: DraftAttachment; screenshot?: DraftAttachment & {game: GameActivity}};
const doNothing = () => {};

export function OverlayConversation({
 state,
 channel,
 game,
 interactive,
 draft,
 setDraft,
 history,
 setHistory,
 request
}: {
 state: ChatState;
 channel: OverlayChannel;
 game?: GameActivity | null;
 interactive: boolean;
 draft: OverlayDraft;
 setDraft: (draft: OverlayDraft) => void;
 history: OverlayHistory;
 setHistory: (history: OverlayHistory) => void;
 request: OverlayRequest;
}) {
 const [pending, setPending] = useState(false);
 const [capture, setCapture] = useState(false);
 const [loadingHistory, setLoadingHistory] = useState(false);
 const [error, setError] = useState('');
 const input = useRef<HTMLTextAreaElement>(null);
 const log = useRef<HTMLDivElement>(null);
 const last = useRef<string>(undefined);
 const seen = useRef(new Set<string>());
 const currentDraft = useRef(draft);
 currentDraft.current = draft;
 const assistant = channel.kind === 'assistant';
 const channelMessages = useMemo(
  () => state.messages.filter(item => item.channel === channel.id),
  [state.messages, channel.id]
 );
 const messages = [...new Map([...history.messages, ...channelMessages].map(item => [item.id, item])).values()];
 const tail = messages.at(-1)?.id;
 const group = state.groups.find(item => item.id === channel.group);
 const attachment = draft.file ?? draft.screenshot;
 const sendDisabled = pending || (!draft.text.trim() && !attachment);
 const searchGifs = useCallback(
  async (query: string, kind: MediaKind = 'gif') =>
   (await request({type: 'gif-search', channel: channel.id, query, kind})) as GifItem[],
  [channel.id, request]
 );

 useEffect(() => {
  if (interactive) input.current?.focus();
 }, [interactive]);
 useEffect(() => {
  const box = log.current;
  if (box && tail !== last.current) box.scrollTop = box.scrollHeight;
  last.current = tail;
 }, [tail]);
 useEffect(() => {
  if (draft.screenshot && draft.screenshot.game.id !== game?.id) setDraft({text: currentDraft.current.text});
 }, [game?.id, draft.screenshot, setDraft]);
 useEffect(() => {
  if (!interactive || !log.current) return;
  const observer = new IntersectionObserver(
   entries => {
    const ids = entries.flatMap(entry => {
     const id = (entry.target as HTMLElement).dataset.messageId;
     if (!entry.isIntersecting || !id || seen.current.has(id)) return [];
     seen.current.add(id);
     return [id];
    });
    if (ids.length)
     void request({type: 'seen', channel: channel.id, messages: ids}).catch(() => {
      ids.forEach(id => seen.current.delete(id));
     });
   },
   {root: log.current, threshold: 0.3}
  );
  const own = new Set(
   [...history.messages, ...channelMessages].filter(message => message.user === state.me.id).map(message => message.id)
  );
  log.current.querySelectorAll<HTMLElement>('[data-message-id]').forEach(node => {
   if (node.dataset.messageId && !own.has(node.dataset.messageId)) observer.observe(node);
  });
  return () => observer.disconnect();
 }, [interactive, channel.id, channelMessages, state.me.id, request, history]);

 async function older() {
  const initial = messages[0];
  if (!initial || loadingHistory) return;
  setLoadingHistory(true);
  try {
   const result = (await request({type: 'older', channel: channel.id, before: initial.id})) as MessagesPage;
   const box = log.current;
   const height = box?.scrollHeight || 0;
   setHistory({messages: [...result.messages, ...history.messages], hasMore: result.hasMore});
   if (box)
    requestAnimationFrame(() => {
     box.scrollTop += box.scrollHeight - height;
    });
  } catch (reason) {
   setError(String(reason));
  } finally {
   setLoadingHistory(false);
  }
 }

 function attach(files: File[]) {
  if (files.length !== 1 || currentDraft.current.file || currentDraft.current.screenshot) {
   setError('В оверлее можно прикрепить один файл. Удалите текущее вложение перед заменой.');
   return;
  }
  const invalid = attachmentSelectionError(0, files);
  if (invalid) {
   setError(invalid);
   return;
  }
  setError('');
  setDraft({...currentDraft.current, file: {file: files[0], id: crypto.randomUUID()}});
 }

 async function screenshot() {
  if (!game || capture || pending || currentDraft.current.file) return;
  setCapture(true);
  setError('');
  try {
   const bytes = await tauri.commands.gameOverlay.capture();
   const file = new File([bytes], 'Снимок игры.jpg', {type: 'image/jpeg'});
   setDraft({...currentDraft.current, screenshot: {file, id: crypto.randomUUID(), game}});
   input.current?.focus();
  } catch (reason) {
   setError(String(reason));
  } finally {
   setCapture(false);
  }
 }

 async function send() {
  if (sendDisabled) return;
  const outgoing = draft;
  setPending(true);
  setError('');
  try {
   const frame = outgoing.screenshot;
   await request({
    type: 'send',
    channel: channel.id,
    text: outgoing.text,
    ...(outgoing.file
     ? {attachment: await readAttachment(outgoing.file.file), attachmentId: outgoing.file.id}
     : frame && {attachment: await readAttachment(frame.file), captureId: frame.id, capturedGame: frame.game})
   });
   if (currentDraft.current === outgoing) setDraft({text: ''});
  } catch (reason) {
   setError(String(reason));
  } finally {
   setPending(false);
  }
 }

 return (
  <AttachmentDropZone
   channel={channel.id}
   disabled={!interactive || pending || capture}
   details="Один файл до 10 МиБ"
   onFiles={attach}
  >
   <div ref={log} className="game-overlay-history" role="log" aria-label="История переписки">
    {history.hasMore && messages.length > 0 && (
     <Button variant="ghost" size="xs" onClick={() => void older()} disabled={loadingHistory}>
      Более ранние сообщения
     </Button>
    )}
    <MessageGroup>
     {messages.map(message => (
      <OverlayMessage key={message.id} {...{message, state, request}} />
     ))}
    </MessageGroup>
    {!messages.length && <p className="text-muted-foreground text-xs">Сообщений пока нет</p>}
   </div>
   <footer className="game-overlay-composer">
    {assistant && game && (
     <Badge variant="secondary" className="mb-2">
      <Gamepad2 aria-hidden="true" />
      {game.name}
     </Badge>
    )}
    {error && (
     <p role="alert" className="text-destructive mb-2 text-xs">
      {error}
     </p>
    )}
    <AssistantComposer
     state={state}
     channel={channel.id}
     group={channel.group}
     draft={draft.text}
     setDraft={text => setDraft({...currentDraft.current, text})}
     onSubmit={event => {
      event.preventDefault();
      void send();
     }}
     onSearch={doNothing}
     onPaste={doNothing}
     disabled={!interactive}
     sendDisabled={sendDisabled || !interactive}
     hasAttachment={!!attachment}
     placeholder={
      assistant ? 'Написать Сомбре' : channel.kind === 'dialog' ? 'Написать сообщение' : 'Написать в ' + channel.name
     }
     textareaRef={input}
     attachments={
      <AttachmentDraftPreview
       disabled={pending}
       attachments={attachment ? [attachment] : []}
       onRemove={() => setDraft({text: currentDraft.current.text})}
      />
     }
     trailingActions={
      <>
       {assistant && (
        <TooltipLabel content="Сделать снимок игры">
         <ComposerIconButton
          aria-label="Сделать снимок игры"
          disabled={!interactive || !game || capture || pending || !!draft.file}
          onClick={() => void screenshot()}
         >
          <Image size={16} />
         </ComposerIconButton>
        </TooltipLabel>
       )}
       <ExpressionPicker
        state={state}
        group={group}
        disabled={!interactive}
        refresh={async () => {}}
        onError={setError}
        onManage={doNothing}
        onEmoji={emoji => setDraft({...currentDraft.current, text: currentDraft.current.text + emoji})}
        searchGifs={searchGifs}
        onGif={async link => {
         await request({type: 'gif-send', channel: channel.id, link});
        }}
        onSticker={async id => {
         await request({type: 'sticker', channel: channel.id, sticker: id});
        }}
       />
      </>
     }
     sendButton={
      <ComposerSendButton type="submit" disabled={sendDisabled || !interactive} aria-label="Отправить сообщение">
       <MotionIcon icon={ArrowUp} kind="send" size={16} />
      </ComposerSendButton>
     }
    />
   </footer>
  </AttachmentDropZone>
 );
}
