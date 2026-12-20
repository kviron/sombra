import {useEffect, useSyncExternalStore} from 'react';
import {Channel, tauri} from '@/shared/api';
import type {
 CatalogItem,
 WallpaperCatalog,
 SteamWorkshopItem,
 WorkshopDownloadEvent,
 WorkshopDownloaderStatus
} from '@/shared/types';

import {
 applyWorkshopProgress,
 assignTransferState,
 transferActive,
 type DownloadState,
 type WorkshopTransfer
} from './workshop-transfer-state';
import {invalidateLocalCatalog} from './workshop-catalog-cache';
import {forgetObservedWorkshopItems, recordCompletedWorkshopItem} from './workshop-installed';
export {transferActive, type WorkshopTransfer} from './workshop-transfer-state';

const listeners = new Set<() => void>();
const emptyResults: CatalogItem[] = [];
let completedItems = emptyResults;
let current: WorkshopTransfer | undefined;
let activeAttempt: string | undefined;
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
   let next: WorkshopDownloaderStatus = 'unsupported';
   try {
    if (tauri.isTauri()) next = await tauri.commands.wallpapers.workshopDownloaderStatus();
   } catch {
    // When the optional native helper is unavailable, preserve the normal Steam path.
   }
   status = next;
   notify();
  })();
 }, []);
 return value;
}

export function useWorkshopCompletedItems() {
 return useSyncExternalStore(
  subscribe,
  () => completedItems,
  () => emptyResults
 );
}

export function acknowledgeWorkshopCatalog(snapshot: WallpaperCatalog | null) {
 const next = forgetObservedWorkshopItems(completedItems, snapshot);
 if (next === completedItems) return;
 completedItems = next;
 notify();
}

export function forgetRemovedWorkshopItem(id: string) {
 completedItems = completedItems.filter(item => item.id !== id);
 if (current?.item.id === id && !transferActive(current)) setTransfer(undefined);
 else notify();
}

export function useWorkshopTransfer() {
 return useSyncExternalStore(subscribe, getTransfer, () => undefined);
}

function setTransfer(next: WorkshopTransfer | undefined) {
 if (next === current) return;
 current = next;
 notify();
}

function advance(attempt: string, state: DownloadState, cancelError?: string) {
 setTransfer(assignTransferState(current, attempt, state, cancelError));
}

// A sign-in transition invalidates visible snapshots before a previous native
// invocation can complete. Published files stay in the local catalog.
function discardForAccountChange() {
 const attempt = activeAttempt;
 completedItems = emptyResults;
 if (current) setTransfer(undefined);
 else notify();
 if (attempt) void tauri.commands.wallpapers.cancelWorkshopDownload(attempt).catch(() => {});
}
if (typeof window !== 'undefined') window.addEventListener('authchange', discardForAccountChange);
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('authchange', discardForAccountChange));

export async function startWorkshopTransfer(item: SteamWorkshopItem, repair = false) {
 if (status !== 'ready' || activeAttempt) return;
 const attempt = crypto.randomUUID();
 activeAttempt = attempt;
 setTransfer({item, attempt, repair, state: {phase: 'preparing'}});
 // The channel belongs to the job, not to the catalog tab or a mounted card.
 let updateChannel: Channel<WorkshopDownloadEvent> | undefined;
 try {
  updateChannel = new Channel<WorkshopDownloadEvent>();
  updateChannel.onmessage = event => setTransfer(applyWorkshopProgress(current, attempt, event));
  const entry = await tauri.commands.wallpapers.downloadWorkshopItem(item.id, attempt, updateChannel, repair);
  // Native publication changes the local resolver for every scope. Old scans
  // become obsolete before an observing scope can acknowledge the overlay.
  invalidateLocalCatalog();
  if (current?.attempt === attempt) {
   completedItems = recordCompletedWorkshopItem(completedItems, entry);
   advance(attempt, {phase: 'complete', entry});
  }
 } catch (reason) {
  const error = reason && typeof reason === 'object' && 'code' in reason ? reason : undefined;
  if (error?.code === 'canceled') advance(attempt, {phase: 'canceled'});
  else
   advance(attempt, {
    phase: 'error',
    message:
     error && 'message' in error && typeof error.message === 'string'
      ? error.message
      : typeof reason === 'string'
        ? reason
        : 'Не удалось скачать обои.'
   });
 } finally {
  if (activeAttempt === attempt) activeAttempt = undefined;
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
