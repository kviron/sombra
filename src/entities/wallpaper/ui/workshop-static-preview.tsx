import type {CatalogItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';

const displayMiB = (bytes: number) =>
 new Intl.NumberFormat('ru', {maximumFractionDigits: 2}).format(bytes / (1024 * 1024));

function restriction(item: CatalogItem): string | undefined {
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
 if (item.kind === 'scene') return 'Сцены Wallpaper Engine не воспроизводятся в Sombra.';
 if (item.kind === 'web') return 'Веб-обои Workshop не запускаются в Sombra.';
 return 'Для этого проекта доступна только картинка.';
}

export function WorkshopStaticPreview({item, busy, onApply}: {item: CatalogItem; busy: boolean; onApply: () => void}) {
 const reason = restriction(item);
 const isPoster = item.importKind === 'preview';
 if (!reason && !isPoster) return null;
 return (
  <div className="border-glass-line text-muted-foreground grid min-w-0 gap-1.5 border-t px-2.5 py-2 text-xs">
   {reason && <p>{reason}</p>}
   {isPoster && (
    <Button
     type="button"
     size="xs"
     variant="outline"
     disabled={busy}
     className="h-auto min-h-6 max-w-full justify-self-start py-1 text-left whitespace-normal"
     onClick={onApply}
    >
     Установить статичное превью
    </Button>
   )}
  </div>
 );
}
