import {StickerLibrary} from '@/entities/sticker';
import {Button} from '@/shared/ui/button';
import {Skeleton} from '@/shared/ui/skeleton';
import {useBotStickers} from '../model/use-bot-stickers';

export function BotStickerSettings({bot, supported}: {bot: string; supported: boolean}) {
 const model = useBotStickers(bot, supported);
 if (!supported)
  return (
   <p className="text-muted-foreground text-sm">
    Редактирование личных стикеров бота будет доступно после обновления сервера.
   </p>
  );
 if (model.busy)
  return (
   <div role="status" aria-label="Загрузка стикеров бота" className="grid grid-cols-3 gap-3">
    {[0, 1, 2].map(key => (
     <Skeleton key={key} className="h-28 rounded-lg" />
    ))}
   </div>
  );
 return (
  <div className="grid gap-3">
   {model.error && (
    <div role="alert" className="text-destructive text-sm">
     {model.error}
     <Button type="button" variant="outline" size="sm" onClick={() => void model.refresh().catch(() => {})}>
      Повторить
     </Button>
    </div>
   )}
   <StickerLibrary
    bot={bot}
    user={bot}
    stickers={model.items}
    settingsLayout
    editingSupported
    refresh={model.refresh}
   />
  </div>
 );
}
