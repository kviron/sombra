import {conversationService} from '@/entities/conversation';
import {gifPublication, gifService} from '@/entities/gif';
import {messageService} from '@/entities/message';
import {stickerService} from '@/entities/sticker';
import {tauri} from '@/shared/api';
import type {GameOverlayAction, OverlayNotice} from '@/shared/types/game-overlay';
import {overlayDestination, projectOverlay, sombraUser, visibleOverlayChannel} from './game-overlay-rules';
import {overlayVoiceAction} from './game-overlay-voice-actions';
import type {OverlayBridgeOptions} from './game-overlay-projection';

const maxImageBytes = 10 * 1024 * 1024;
type DispatchContext = {
 current: () => OverlayBridgeOptions;
 selection: {current: string | undefined};
 setRoute: (route: {account: string; channel: string}) => void;
 noticeTargets: Map<string, OverlayNotice['target']>;
 uploaded: Map<string, string>;
 earlier: Map<string, Set<string>>;
};

export async function dispatchGameOverlayAction(
 action: GameOverlayAction,
 {current, selection, setRoute, noticeTargets, uploaded, earlier}: DispatchContext
) {
 const options = current();
 const {state, voice, refresh} = options;
 if (!state || state.me.id !== action.account) throw new Error('Сессия изменилась.');
 const ensureSession = () => {
  if (current().state?.me.id !== action.account) throw new Error('Сессия изменилась.');
 };
 const scope = (channel: string) => {
  const destination = overlayDestination(state, voice.room, selection.current, channel);
  if (!destination) throw new Error('Переписка недоступна.');
  return destination;
 };
 const select = (channel: string) => {
  ensureSession();
  selection.current = channel;
  setRoute({account: action.account, channel});
  return channel;
 };

 if (action.type === 'open') {
  const target = noticeTargets.get(action.target?.message);
  if (
   !target ||
   target.account !== state.me.id ||
   action.target.account !== target.account ||
   action.target.channel !== target.channel ||
   !visibleOverlayChannel(state, target.channel)
  )
   throw new Error('Переписка недоступна.');
  noticeTargets.delete(target.message);
  return select(target.channel);
 }
 if (action.type === 'assistant') {
  const user = sombraUser(state);
  if (!user) throw new Error('Сомбра сейчас недоступна.');
  const existing = projectOverlay(state).channels.find(item => item.kind === 'assistant');
  if (existing) return select(existing.id);
  const dialog = await conversationService.createDialog({members: [user], name: ''});
  ensureSession();
  await refresh();
  ensureSession();
  return select(dialog.id);
 }
 if (action.type === 'select') {
  scope(action.channel);
  return select(action.channel);
 }
 if (action.type === 'gif-search' || action.type === 'gif-resolve' || action.type === 'gif-send') {
  scope(action.channel);
  if (!state.gifProvider) throw new Error('Медиа недоступны.');
  if (action.type === 'gif-search') {
   if (typeof action.query !== 'string' || Array.from(action.query).length > 80) throw new Error('Проверьте запрос.');
   if (action.kind !== undefined && !['gif', 'clip', 'meme', 'sticker'].includes(action.kind))
    throw new Error('Неизвестный тип медиа.');
   return gifService.search(action.query, action.kind);
  }
  const link = typeof action.link === 'string' && gifPublication(action.link, state.gifProvider);
  if (!link) throw new Error('Ссылка на медиа недоступна.');
  if (action.type === 'gif-resolve') return gifService.resolve(link);
  const response = await messageService.send<{id?: string}>({channel: action.channel, text: link});
  ensureSession();
  void refresh().catch(() => {});
  return response.id;
 }
 if (action.type === 'send') {
  scope(action.channel);
  const text = action.text.trim();
  const attachment = action.attachment;
  if (text.length > 2000 || (!text && !attachment)) throw new Error('Проверьте текст сообщения.');
  const status = await tauri.commands.gameOverlay.status();
  ensureSession();
  const destination = overlayDestination(state, voice.room, selection.current, action.channel, status.game);
  if (!destination) throw new Error('Переписка недоступна.');
  const dropped = action.attachmentId !== undefined;
  const key = dropped ? action.attachmentId : action.captureId;
  if (attachment) {
   if (
    !key ||
    !/^[0-9a-f-]{36}$/i.test(key) ||
    typeof attachment.data !== 'string' ||
    !attachment.data.length ||
    attachment.data.length > Math.ceil(maxImageBytes / 3) * 4
   ) {
    throw new Error('Не удалось подготовить вложение.');
   }
   if (
    dropped
     ? action.captureId || action.capturedGame
     : !destination.gameContext ||
       action.capturedGame?.id !== destination.gameContext.id ||
       attachment.mime !== 'image/jpeg'
   )
    throw new Error('Сделайте новый снимок текущей игры.');
  }
  let attachmentIds: string[] | undefined;
  if (attachment && key) {
   const uploadKey = JSON.stringify([action.channel, dropped, key]);
   let id = uploaded.get(uploadKey);
   if (!id) {
    id = (await messageService.uploadAttachment<{id: string}>({channel: action.channel, attachment})).id;
    ensureSession();
    if (uploaded.size >= 64) {
     const oldest = uploaded.keys().next().value;
     if (oldest) uploaded.delete(oldest);
    }
    uploaded.set(uploadKey, id);
   }
   attachmentIds = [id];
  }
  const response = await messageService.send<{id?: string}>({...destination, text, attachment_ids: attachmentIds});
  ensureSession();
  void refresh().catch(() => {});
  return response.id;
 }
 if (action.type === 'sticker-image') {
  const allowed = projectOverlay(state, voice.room, selection.current).state.stickers.some(
   sticker => sticker.id === action.id
  );
  if (!allowed) throw new Error('Стикер недоступен.');
  const payload = {sticker: action.id};
  return action.variant === 'thumbnail' ? stickerService.thumbnail(payload) : stickerService.image(payload);
 }
 if (action.type === 'sticker') {
  scope(action.channel);
  if (!state.stickers.some(sticker => sticker.id === action.sticker)) throw new Error('Стикер недоступен.');
  await messageService.send({channel: action.channel, sticker: action.sticker});
  void refresh().catch(() => {});
  return;
 }
 if (action.type === 'older') {
  scope(action.channel);
  const result = await messageService.page({channel: action.channel, before: action.before});
  ensureSession();
  const ids = earlier.get(action.channel) || new Set<string>();
  result.messages.forEach(message => ids.add(message.id));
  if (ids.size > 2000) ids.delete(ids.values().next().value as string);
  earlier.set(action.channel, ids);
  return result;
 }
 if (action.type === 'attachment') {
  scope(action.channel);
  const known =
   state.messages.some(message => message.channel === action.channel && message.id === action.message) ||
   earlier.get(action.channel)?.has(action.message);
  if (!known) throw new Error('Вложение недоступно.');
  return messageService.attachment({message: action.message, attachment_id: action.attachmentId});
 }
 if (action.type === 'seen') {
  scope(action.channel);
  const display = new Set(state.messages.filter(item => item.channel === action.channel).map(item => item.id));
  const loaded = earlier.get(action.channel);
  const messages = action.messages.slice(-100).filter(id => display.has(id) || loaded?.has(id));
  if (messages.length) await messageService.markRead({channel: action.channel, messages});
  return;
 }

 if (!('room' in action)) throw new Error('Действие оверлея недоступно.');
 return overlayVoiceAction(action, {...options, state}, ensureSession);
}
