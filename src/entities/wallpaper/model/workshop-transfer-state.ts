import type {CatalogItem, SteamWorkshopItem, WorkshopDownloadEvent} from '@/shared/types';

export type DownloadState =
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
 repair?: boolean;
 sessionNotSaved?: boolean;
};

export function transferActive(transfer?: WorkshopTransfer) {
 switch (transfer?.state.phase) {
  case 'preparing':
  case 'qr':
  case 'downloading':
  case 'canceling':
   return true;
  default:
   return false;
 }
}

export function assignTransferState(
 current: WorkshopTransfer | undefined,
 attempt: string,
 state: DownloadState,
 cancelError?: string
) {
 return current?.attempt === attempt ? {...current, state, cancelError} : current;
}

export function applyWorkshopProgress(
 current: WorkshopTransfer | undefined,
 attempt: string,
 event: WorkshopDownloadEvent
) {
 if (current?.attempt !== attempt || !transferActive(current) || current.state.phase === 'canceling') return current;
 if (event.state === 'sessionNotSaved') return {...current, sessionNotSaved: true};
 const state: DownloadState =
  event.state === 'qr'
   ? {phase: 'qr', rows: event.rows}
   : event.state === 'downloading'
     ? {phase: 'downloading', percent: event.percent ?? undefined}
     : {phase: 'preparing'};
 return assignTransferState(current, attempt, state, current.cancelError);
}
