import type {CatalogItem, WorkshopDownloaderStatus} from '@/shared/types';

export type WorkshopCardActionKind = 'apply' | 'poster' | 'download' | 'steam' | 'progress' | 'unavailable' | 'none';

// Catalog source never decides how an installed item is applied.
export function workshopCardAction({
 local,
 transferring,
 awaitingRetry,
 downloader
}: {
 local?: CatalogItem;
 transferring?: boolean;
 awaitingRetry?: boolean;
 downloader?: WorkshopDownloaderStatus | 'checking';
}): WorkshopCardActionKind {
 if (transferring) return 'progress';
 if (
  local?.importKind === 'video' ||
  local?.importKind === 'image' ||
  local?.importKind === 'scene' ||
  local?.importKind === 'web'
 )
  return 'apply';
 if (local?.importKind === 'preview') return 'poster';
 if (local) return 'unavailable';
 if (awaitingRetry) return 'none';
 if (downloader === 'ready') return 'download';
 return downloader && downloader !== 'checking' ? 'steam' : 'none';
}

const displayMiB = (bytes: number) =>
 new Intl.NumberFormat('ru', {maximumFractionDigits: 2}).format(bytes / (1024 * 1024));

export function workshopMediaRestriction(item: CatalogItem): string | undefined {
 switch (item.videoIssue?.reason) {
  case 'tooLarge':
   return (
    'Видео весит ' + displayMiB(item.videoIssue.bytes) + ' МиБ; предел ' + displayMiB(item.videoIssue.limit) + ' МиБ.'
   );
  case 'missing':
   return 'В проекте не найден файл видео.';
  case 'unsupported':
   return 'Не удалось прочитать видео в MP4 или WebM.';
 }
 if (item.importKind !== 'preview') return;
 if (item.kind === 'scene') return 'Нет совместимого пакета для живого воспроизведения сцены.';
 if (item.kind === 'web') return 'Нет совместимого локального HTML/CSS-проекта; JavaScript не поддерживается.';
 return 'Для этого проекта доступна только картинка.';
}
