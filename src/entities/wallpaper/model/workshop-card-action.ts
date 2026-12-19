import type {CatalogItem, WorkshopDownloaderStatus} from '@/shared/types';

export type WorkshopCardActionKind = 'apply' | 'poster' | 'download' | 'steam' | 'progress' | 'unavailable' | 'none';

// Catalog source never decides how an installed item is applied.
export function workshopCardAction({
 local, transferring, awaitingRetry, downloader
}: {
 local?: CatalogItem;
 transferring?: boolean;
 awaitingRetry?: boolean;
 downloader?: WorkshopDownloaderStatus | 'checking';
}): WorkshopCardActionKind {
 if (transferring) return 'progress';
 if (local?.importKind === 'video' || local?.importKind === 'image') return 'apply';
 if (local?.importKind === 'preview') return 'poster';
 if (local) return 'unavailable';
 if (awaitingRetry) return 'none';
 if (downloader === 'ready') return 'download';
 return downloader && downloader !== 'checking' ? 'steam' : 'none';
}
