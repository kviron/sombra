import {useEffect, useSyncExternalStore} from 'react';
import {Channel, tauri} from '@/shared/api';
import type {CatalogItem, SteamWorkshopItem, WorkshopDownloadEvent, WorkshopDownloaderStatus} from '@/shared/types';

type DownloadState =
 | {phase: 'preparing'}
 | {phase: 'qr'; rows: string[]}
 | {phase: 'downloading'; percent?: number}
 | {phase: 'canceling'}
 | {phase: 'canceled'}
 | {phase: 'complete'; entry: CatalogItem}
 | {phase: 'error'; message: string};

export type WorkshopTransfer = {
 item: SteamWorkshopItem;
 attempt: string;
 state: DownloadState;
 cancelError?: string;
};

const listeners = new Set<() => void>();
let current: WorkshopTransfer | undefined;
let status: WorkshopDownloaderStatus | 'checking' = 'checking';
let statusRequest: Promise<void> | undefined;
const subscribe = (listener: () => void) => {
 listeners.add(listener);
 return () => listeners.delete(listener);
};
function notify() {
 for (const listener of listeners) listener();
}
const getTransfer = () => current;
const getStatus = () => status;
const serverStatus = () => 'unsupported' as const;

export function useWorkshopDownloaderStatus() {
 const value = useSyncExternalStore(subscribe, getStatus, serverStatus);
 useEffect(() => {
  statusRequest ??= (async () => {
   let ready = false;
   try {
    ready = tauri.isTauri() && (await tauri.commands.wallpapers.workshopDownloaderStatus()) === 'ready';
   } catch {
    // When the optional native helper is unavailable, preserve the normal Steam path.
   }
   status = ready ? 'ready' : 'unsupported';
   notify();
  })();
 }, []);
 return value;
}

export function useWorkshopTransfer() {
 return useSyncExternalStore(subscribe, getTransfer, () => undefined);
}

export function transferActive(transfer?: WorkshopTransfer) {
 return (
  transfer?.state.phase === 'preparing' ||
  transfer?.state.phase === 'qr' ||
  transfer?.state.phase === 'downloading' ||
  transfer?.state.phase === 'canceling'
 );
}

function advance(attempt: string, state: DownloadState, cancelError?: string) {
 if (current?.attempt !== attempt) return;
 current = {...current, state, cancelError};
 notify();
}

function eventState(event: WorkshopDownloadEvent): DownloadState {
 if (event.state === 'qr') return {phase: 'qr', rows: event.rows};
 if (event.state === 'downloading') return {phase: 'downloading', percent: event.percent ?? undefined};
 return {phase: 'preparing'};
}

export async function startWorkshopTransfer(item: SteamWorkshopItem) {
 if (status !== 'ready' || transferActive(current)) return;
 const attempt = crypto.randomUUID();
 current = {item, attempt, state: {phase: 'preparing'}};
 notify();
 // The channel belongs to the job, not to the catalog tab or a mounted card.
 let updateChannel: Channel<WorkshopDownloadEvent> | undefined;
 const cancelForAccountChange = () => void cancelWorkshopTransfer(attempt);
 window.addEventListener('authchange', cancelForAccountChange);
 try {
  updateChannel = new Channel<WorkshopDownloadEvent>();
  updateChannel.onmessage = event => {
   if (current?.attempt === attempt && current.state.phase !== 'canceling' && transferActive(current)) {
    advance(attempt, eventState(event), current.cancelError);
   }
  };
  const entry = await tauri.commands.wallpapers.downloadWorkshopItem(item.id, attempt, updateChannel);
  advance(attempt, {phase: 'complete', entry});
 } catch (reason) {
  if (reason === 'Загрузка отменена.') advance(attempt, {phase: 'canceled'});
  else
   advance(attempt, {
    phase: 'error',
    message: typeof reason === 'string' ? reason : 'Не удалось скачать обои.'
   });
 } finally {
  window.removeEventListener('authchange', cancelForAccountChange);
  if (updateChannel) updateChannel.onmessage = () => {};
 }
}

export async function cancelWorkshopTransfer(attempt: string) {
 const transfer = current;
 if (!transfer || transfer.attempt !== attempt || !transferActive(transfer) || transfer.state.phase === 'canceling')
  return;
 const previous = transfer.state;
 advance(attempt, {phase: 'canceling'});
 try {
  await tauri.commands.wallpapers.cancelWorkshopDownload(attempt);
 } catch {
  if (current?.attempt === attempt && current.state.phase === 'canceling') {
   advance(attempt, previous, 'Не удалось отменить. Загрузка ещё может продолжаться.');
  }
 }
}
