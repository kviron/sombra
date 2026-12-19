import {Channel, tauri, type ImageTransferEvent} from './tauri';
import {readAttachmentResponse, type AttachmentTransfer} from '@/shared/lib/attachment-transfer';
import {createAvatarCache} from './avatars';
import {
 notifyAttachmentCacheChange,
 attachmentCacheWriteEpoch,
 acceptAttachmentCacheState,
 attachmentCacheGeneration,
 attachmentCacheNeedsState,
 readAttachmentCache,
 visibleAttachment,
 writeAttachmentCache,
 resetAttachmentCacheAccess,
 getBrowserAttachmentCacheInfo,
 setBrowserAttachmentCacheLimit,
 clearBrowserAttachmentCache,
 type CacheInfo
} from './attachment-cache';
export type {CacheInfo} from './attachment-cache';
export {CacheUnavailable} from './attachment-cache';
export const getAttachmentCacheInfo = (): Promise<CacheInfo> =>
 tauri.isTauri() ? tauri.commands.cache.info<CacheInfo>() : getBrowserAttachmentCacheInfo();
export async function setAttachmentCacheLimit(limitMiB: number): Promise<CacheInfo> {
 const result = await (tauri.isTauri()
  ? tauri.commands.cache.setLimit<CacheInfo>(limitMiB)
  : setBrowserAttachmentCacheLimit(limitMiB));
 attachmentRequests.clear();
 notifyAttachmentCacheChange();
 return result;
}
export async function clearAttachmentCache(): Promise<CacheInfo> {
 const result = await (tauri.isTauri() ? tauri.commands.cache.clear<CacheInfo>() : clearBrowserAttachmentCache());
 attachmentRequests.clear();
 notifyAttachmentCacheChange();
 return result;
}
export async function chooseAttachmentCacheDirectory(): Promise<CacheInfo | null> {
 if (!tauri.isTauri()) throw new Error('Папку кэша можно менять в установленной Sombra.');
 const result = await tauri.commands.cache.chooseDirectory<CacheInfo>();
 if (result) {
  attachmentRequests.clear();
  notifyAttachmentCacheChange();
 }
 return result;
}
export async function resetAttachmentCacheDirectory(): Promise<CacheInfo> {
 if (!tauri.isTauri()) throw new Error('Папку кэша можно менять в установленной Sombra.');
 const result = await tauri.commands.cache.resetDirectory<CacheInfo>();
 attachmentRequests.clear();
 notifyAttachmentCacheChange();
 return result;
}
let stateRequest = 0,
 acceptedStateRequest = 0,
 rawStateRequest = 0,
 acceptedRawStateRequest = 0,
 sessionGeneration = 0;
const attachmentRequests = new Map<string, Promise<unknown>>();
// Several places read the same snapshot at nearly the same moment (a poll tick and a
// notification activation, say). One request answers them all; mutating ops are never merged.
const readOperations = new Set([
 'state',
 'music_state',
 'music_file',
 'sessions',
 'get_bot_settings',
 'bot_get_model_settings',
 'message_readers',
 'list_public_sticker_packs',
 'search_conversation_members'
]);
const readRequests = new Map<string, Promise<unknown>>();
/** Pictures are fetched once per version: see avatars.ts. */
const avatars = createAvatarCache(async ref =>
 request<{kind: string; id: string; sha: string; data: string}>('avatar_file', {
  kind: ref.kind,
  id: ref.id,
  sha: ref.sha
 })
);
export const session = () => localStorage.getItem('mines-session') || '';
export const sessionEpoch = () => sessionGeneration;
export function clearSession() {
 sessionGeneration++;
 resetAttachmentCacheAccess();
 attachmentRequests.clear();
 readRequests.clear();
 avatars.clear();
 localStorage.removeItem('mines-session');
 sessionStorage.removeItem('mines-jwt');
 window.dispatchEvent(new CustomEvent('authchange', {detail: 'cleared'}));
 if (window.location.hash !== '#register') window.location.hash = '#login';
}
export class ApiConnectionError extends Error {}
export function applyDesktopAccountSession() {
 sessionGeneration++;
 resetAttachmentCacheAccess();
 attachmentRequests.clear();
 readRequests.clear();
 avatars.clear();
 localStorage.removeItem('mines-session');
 window.dispatchEvent(new CustomEvent('authchange', {detail: 'desktop-switch'}));
}
export class StaleChatState extends Error {
 constructor(readonly kind: 'session' | 'order') {
  super(kind === 'session' ? 'Сессия изменилась.' : 'История уже обновлена.');
 }
}
export async function request<T = any>(
 op: string,
 data: Record<string, unknown> = {},
 transfer?: AttachmentTransfer
): Promise<T> {
 if (op === 'attachment_file' && transfer) return perform<T>(op, data, transfer);
 // Ask polling snapshots for avatar hashes instead of inline pictures.
 const payload = op === 'state' ? {avatar_assets: true, ...data} : data;
 if (!readOperations.has(op)) return perform<T>(op, payload);
 const key = op + '\n' + JSON.stringify(payload);
 const shared = readRequests.get(key);
 if (shared) return shared as Promise<T>;
 const request = perform<T>(op, payload);
 readRequests.set(key, request);
 try {
  return await request;
 } finally {
  if (readRequests.get(key) === request) readRequests.delete(key);
 }
}
import type {AttachmentFile, ChatState, User} from '@/shared/types';
import {uniqueIds, uniqueRows} from './unique-rows';
export {uniqueRows} from './unique-rows';
function normalizeState(state: ChatState): ChatState {
 return {
  ...state,
  dialogs: uniqueRows(state.dialogs, 'переписках').map(dialog => ({...dialog, members: uniqueIds(dialog.members)})),
  users: uniqueRows(state.users, 'участниках'),
  groups: uniqueRows(state.groups, 'группах').map(group => ({
   ...group,
   members: uniqueIds(group.members),
   channels: uniqueRows(group.channels, 'каналах группы')
  })),
  messages: uniqueRows(state.messages, 'сообщениях'),
  friends: uniqueRows(state.friends, 'заявках в друзья'),
  dialogCalls: uniqueRows(state.dialogCalls, 'звонках')
 };
}

async function hydrateState<T>(state: T): Promise<T> {
 return normalizeState((await avatars.hydrate(state as unknown as ChatState)) as ChatState) as unknown as T;
}

function requireCurrentState(sequence: number, scope: number) {
 if (scope !== sessionGeneration) throw new StaleChatState('session');
 if (sequence < acceptedStateRequest) throw new StaleChatState('order');
 acceptedStateRequest = sequence;
}

async function nativeImageAttachment<T>(payload: Record<string, unknown>, transfer: AttachmentTransfer): Promise<T> {
 const {signal, onProgress} = transfer;
 signal.throwIfAborted();
 const id = crypto.randomUUID();
 const progress = new Channel<ImageTransferEvent>();
 let started = false;
 const cancel = () => {
  if (started) void tauri.commands.imageAttachment.cancel(id).catch(() => undefined);
 };
 signal.addEventListener('abort', cancel, {once: true});
 progress.onmessage = event => {
  if (event.kind === 'started') {
   started = true;
   if (signal.aborted) cancel();
  } else if (!signal.aborted) onProgress({received: event.received, total: event.total});
 };
 try {
  const result = await tauri.commands.imageAttachment.start<T>(
   {
    message: String(payload.message),
    attachmentId: String(payload.attachment_id),
    thumbnail: payload.thumbnail === true
   },
   id,
   progress
  );
  signal.throwIfAborted();
  return result;
 } finally {
  signal.removeEventListener('abort', cancel);
 }
}

async function perform<T>(op: string, payload: Record<string, unknown>, transfer?: AttachmentTransfer): Promise<T> {
 const sessionScope = sessionGeneration;
 const stateSequence = op === 'state' ? ++stateRequest : 0;
 if (tauri.isTauri()) {
  let result: T;
  try {
   result = transfer
    ? await nativeImageAttachment<T>(payload, transfer)
    : await tauri.commands.remote<T>({op, token: session(), ...payload});
  } catch (error) {
   transfer?.signal.throwIfAborted();
   if (sessionScope !== sessionGeneration) throw new StaleChatState('session');
   const message = String(error);
   const signingIn = op === 'login' || op === 'register' || op === 'mail_code_login';
   if (!signingIn && message.includes('AUTH_REQUIRED') && sessionScope === sessionGeneration) clearSession();
   if (message.startsWith('REMOTE_UNAVAILABLE:')) throw new ApiConnectionError(message.slice(19));
   throw new Error(message, {cause: error});
  }
  if (sessionScope !== sessionGeneration) throw new StaleChatState('session');
  if (op !== 'state') return result;
  requireCurrentState(stateSequence, sessionScope);
  const hydrated = await hydrateState(result);
  requireCurrentState(stateSequence, sessionScope);
  return hydrated;
 }
 if (op === 'login' || op === 'register' || op === 'mail_code_login' || op === 'logout') {
  resetAttachmentCacheAccess();
  attachmentRequests.clear();
 }
 const scope = attachmentCacheGeneration();
 if (op === 'attachment_file') {
  if ('attachment_id' in payload && (typeof payload.attachment_id !== 'string' || !payload.attachment_id))
   throw new Error('Некорректный идентификатор вложения');
  if (payload.metadata_only === true) return browserRaw<T>(op, payload);
  const writeEpoch = attachmentCacheWriteEpoch();
  const key = JSON.stringify([scope, writeEpoch, payload]);
  const existing = transfer ? undefined : attachmentRequests.get(key);
  if (existing) return existing as Promise<T>;
  const request = (async () => {
   transfer?.signal.throwIfAborted();
   if (attachmentCacheNeedsState())
    await browserRaw<ChatState>('state').then(state => acceptAttachmentCacheState(state, scope));
   transfer?.signal.throwIfAborted();
   if (scope !== attachmentCacheGeneration()) throw new Error('Сессия изменилась. Повторите загрузку.');
   const attachmentId = typeof payload.attachment_id === 'string' ? payload.attachment_id : undefined;
   const message = String(payload.message);
   const preview = payload.thumbnail === true;
   const authorized =
    preview && !visibleAttachment(message, attachmentId)
     ? await browserRaw<NonNullable<ReturnType<typeof visibleAttachment>>>(
        op,
        {message, attachment_id: attachmentId, metadata_only: true},
        transfer
       )
     : undefined;
   if (authorized && (typeof authorized.id !== 'string' || (attachmentId && attachmentId !== authorized.id)))
    throw new Error('Сервер вернул другое вложение.');
   if (scope !== attachmentCacheGeneration()) throw new Error('Сессия изменилась.');
   const cached = preview
    ? ((await readAttachmentCache(message, attachmentId, {preview, authorized})) ??
      (await readAttachmentCache(message, attachmentId, {authorized})))
    : await readAttachmentCache(message, attachmentId);
   if (scope !== attachmentCacheGeneration()) throw new Error('Сессия изменилась.');
   transfer?.signal.throwIfAborted();
   if (cached) return cached as T;
   const file = await browserRaw<AttachmentFile & {id?: string}>(
    op,
    attachmentId ? {...payload, with_attachment_id: true} : payload,
    transfer
   );
   transfer?.signal.throwIfAborted();
   if (attachmentId && file.id !== undefined && file.id !== attachmentId)
    throw new Error('Сервер вернул другое вложение.');
   file.cached = false;
   if (scope !== attachmentCacheGeneration()) throw new Error('Сессия изменилась. Повторите загрузку.');
   await writeAttachmentCache(message, file, scope, writeEpoch, attachmentId, {preview, authorized});
   if (scope !== attachmentCacheGeneration()) throw new Error('Сессия изменилась.');
   return file as T;
  })();
  // Image preview leases already coalesce reads; a signal must not cancel an unrelated generic caller.
  if (!transfer) attachmentRequests.set(key, request);
  try {
   return await request;
  } finally {
   if (attachmentRequests.get(key) === request) attachmentRequests.delete(key);
  }
 }
 const result = await browserRaw<T>(op, payload);
 if (op === 'state') {
  requireCurrentState(stateSequence, sessionScope);
  const accepted = await acceptAttachmentCacheState(result as unknown as ChatState, scope);
  const hydrated = (await hydrateState(accepted)) as T;
  requireCurrentState(stateSequence, sessionScope);
  return hydrated;
 }
 return result;
}
async function browserRaw<T>(
 op: string,
 data: Record<string, unknown> = {},
 transfer?: AttachmentTransfer
): Promise<T> {
 const scope = attachmentCacheGeneration(),
  sequence = op === 'state' ? ++rawStateRequest : 0;
 const timeout = AbortSignal.timeout(
  op === 'voice_poll'
   ? 5000
   : op === 'attachment_file' || op === 'upload_message_attachment' || (op === 'message' && data.attachment)
     ? 90000
     : op === 'state'
       ? 30000
       : 15000
 );
 let response: Response;
 try {
  response = await fetch('/api', {
   method: 'POST',
   headers: {'Content-Type': 'application/json'},
   body: JSON.stringify({op, token: session(), ...data}),
   signal: transfer ? AbortSignal.any([timeout, transfer.signal]) : timeout
  });
 } catch {
  transfer?.signal.throwIfAborted();
  throw new ApiConnectionError('Не удалось связаться с сервером. Проверьте соединение и попробуйте снова.');
 }
 if (['voice_poll', 'voice_signal', 'voice_join'].includes(op) && response.status >= 500)
  throw new ApiConnectionError('Сервер временно недоступен');
 let result;
 try {
  result =
   transfer && response.ok && data.metadata_only !== true
    ? await readAttachmentResponse(response, transfer)
    : await response.json();
 } catch {
  transfer?.signal.throwIfAborted();
  throw new Error('Сервер входа недоступен. Попробуйте снова через несколько секунд.');
 }
 transfer?.signal.throwIfAborted();
 if (!result || typeof result !== 'object') throw new Error('Некорректный ответ сервера. Попробуйте снова.');
 const envelope = result as {error?: unknown; data?: T};
 if (response.status === 401) {
  if (scope === attachmentCacheGeneration()) clearSession();
  throw new Error('Сессия завершена. Войдите снова.');
 }
 if (envelope.error && String(envelope.error).includes('AUTH_REQUIRED') && scope === attachmentCacheGeneration())
  clearSession();
 else if (
  (response.status === 403 ||
   (op === 'attachment_file' && String(envelope.error || '').includes('Сообщение не найдено'))) &&
  scope === attachmentCacheGeneration()
 )
  resetAttachmentCacheAccess();
 if (!response.ok) throw new Error(String(envelope.error || 'Сервер недоступен'));
 if (envelope.error) throw new Error(String(envelope.error));
 if (!('data' in result)) throw new Error('Некорректный ответ сервера. Попробуйте снова.');
 if (op === 'state') {
  if (sequence < acceptedRawStateRequest) throw new StaleChatState('order');
  acceptedRawStateRequest = sequence;
 }
 return envelope.data as T;
}
export async function authenticate(op: 'login' | 'register' | 'mail_code_login', data: Record<string, unknown>) {
 const result = await request<{token?: string; user: User}>(op, {
  ...data,
  device: tauri.isTauri() ? 'Sombra · ' + navigator.platform : navigator.userAgent
 });
 if (!result?.user?.id) throw new Error('Сервер не подтвердил вход. Попробуйте снова.');
 sessionGeneration++;
 avatars.clear();
 readRequests.clear();
 if (tauri.isTauri()) {
  resetAttachmentCacheAccess();
  attachmentRequests.clear();
  localStorage.removeItem('mines-session');
 }
 window.dispatchEvent(new CustomEvent('authchange', {detail: 'authenticated'}));
 window.location.hash = '#chat';
}
export async function logout() {
 await request('logout');
 clearSession();
}
