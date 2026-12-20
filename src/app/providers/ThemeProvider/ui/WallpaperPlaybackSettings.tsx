import {useId} from 'react';
import {Info, Undo2} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Slider} from '@/shared/ui/slider';
import {Switch} from '@/shared/ui/switch';
import {tauri} from '@/shared/api';
import {SettingsField} from '@/shared/ui/settings-field';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {defaultWallpaperPlayback, setWallpaperPlayback, useWallpaperPlayback} from '../lib/wallpaper-playback';

const fields = [
 ['brightness', 'Яркость фона'],
 ['saturation', 'Насыщенность фона']
] as const;

const frameRates = [0, 15, 30, 60] as const;

const card = 'glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3';

export function WallpaperPlaybackSettings() {
 const playback = useWallpaperPlayback();
 const colorHeading = useId();
 const playbackHeading = useId();
 const frameRateId = useId();
 const pauseFocusId = useId();
 const pauseHiddenId = useId();
 const statsId = useId();
 const audioId = useId();
 const mediaId = useId();
 const supportsNativeWeb = tauri.isTauri() && /Windows/i.test(navigator.userAgent);
 const atDefault = fields.every(([key]) => playback[key] === defaultWallpaperPlayback[key]);

 return (
  <div className="grid min-w-0 gap-3">
   <section aria-labelledby={colorHeading} className={card}>
    <header className="flex items-center justify-between gap-2">
     <h3 id={colorHeading} className="text-sm font-semibold">
      Цвет обоев
     </h3>
     <Tooltip>
      <TooltipTrigger
       disabled={atDefault}
       render={
        <Button
         type="button"
         variant="ghost"
         size="icon-sm"
         aria-label="Сбросить цвет обоев"
         disabled={atDefault}
         onClick={() =>
          setWallpaperPlayback({
           ...playback,
           brightness: defaultWallpaperPlayback.brightness,
           saturation: defaultWallpaperPlayback.saturation
          })
         }
        >
         <Undo2 aria-hidden="true" />
        </Button>
       }
      />
      <TooltipContent>Сбросить цвет обоев</TooltipContent>
     </Tooltip>
    </header>
    {fields.map(([key, title]) => (
     <div key={key} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-xs">
      <span>{title}</span>
      <span aria-hidden="true" className="text-muted-foreground tabular-nums">
       {playback[key]}%
      </span>
      <Slider
       aria-label={title}
       aria-valuetext={`${playback[key]}%`}
       min={0}
       max={150}
       className="col-span-2 h-6"
       value={[playback[key]]}
       onValueChange={([value]) => setWallpaperPlayback({...playback, [key]: value})}
      />
     </div>
    ))}
   </section>
   <section aria-labelledby={playbackHeading} className={card}>
    <header className="flex items-center justify-between gap-2">
     <h3 id={playbackHeading} className="text-sm font-semibold">
      Воспроизведение видеообоев
     </h3>
     <Tooltip>
      <TooltipTrigger
       render={
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Как работает ограничение кадров">
         <Info aria-hidden="true" />
        </Button>
       }
      />
      <TooltipContent>
       Лимит уменьшает частоту отрисовки, но не декодирования. Если ограничение не поддерживается, видео воспроизводится
       как в файле.
      </TooltipContent>
     </Tooltip>
    </header>
    <div
     role="group"
     aria-labelledby={frameRateId}
     className="flex flex-wrap items-center justify-between gap-2 text-xs"
    >
     <span id={frameRateId}>Частота обновления</span>
     <div className="flex items-center gap-1">
      {frameRates.map(frameRate => (
       <Button
        key={frameRate}
        type="button"
        variant={playback.frameRate === frameRate ? 'secondary' : 'outline'}
        size="xs"
        aria-label={frameRate ? frameRate + ' кадров/с' : 'Авто, как в файле'}
        aria-pressed={playback.frameRate === frameRate}
        onClick={() => setWallpaperPlayback({...playback, frameRate})}
       >
        {frameRate || 'Авто'}
       </Button>
      ))}
     </div>
    </div>
    <div className="divide-y">
     {supportsNativeWeb && (
      <SettingsField
       className="py-2"
       label="Реакция веб-обоев на звук Windows"
       description="Локальный спектр системного звука, в том числе звука звонков. Без доступа к микрофону и без записи."
       descriptionMode="tooltip"
       htmlFor={audioId}
       control={
        <Switch
         id={audioId}
         checked={playback.audioReactive}
         onCheckedChange={audioReactive => setWallpaperPlayback({...playback, audioReactive})}
        />
       }
      />
     )}
     {supportsNativeWeb && (
      <SettingsField
       className="py-2"
       label="Данные о музыке в веб-обоях"
       description="Название трека, исполнитель, альбом и обложка, если они доступны в текущем сеансе Windows. Только для активных веб-обоев с поддержкой этой функции."
       descriptionMode="tooltip"
       htmlFor={mediaId}
       control={
        <Switch
         id={mediaId}
         checked={playback.mediaMetadata}
         onCheckedChange={mediaMetadata => setWallpaperPlayback({...playback, mediaMetadata})}
        />
       }
      />
     )}
     <SettingsField
      className="py-2"
      label="FPS и разрешение в строке заголовка"
      htmlFor={statsId}
      control={
       <Switch
        id={statsId}
        checked={playback.showRenderStats}
        onCheckedChange={showRenderStats => setWallpaperPlayback({...playback, showRenderStats})}
       />
      }
     />
     <SettingsField
      className="py-2"
      label="Пауза, когда окно не в фокусе"
      description="Останавливает видео, даже если Sombra видна на другом мониторе."
      htmlFor={pauseFocusId}
      control={
       <Switch
        id={pauseFocusId}
        checked={playback.pauseWhenInactive}
        onCheckedChange={pauseWhenInactive => setWallpaperPlayback({...playback, pauseWhenInactive})}
       />
      }
     />
     <SettingsField
      className="py-2"
      label="Пауза, когда окно свёрнуто"
      description="В браузере также останавливает видео, когда вкладка Sombra скрыта."
      htmlFor={pauseHiddenId}
      control={
       <Switch
        id={pauseHiddenId}
        checked={playback.pauseWhenHidden}
        onCheckedChange={pauseWhenHidden => setWallpaperPlayback({...playback, pauseWhenHidden})}
       />
      }
     />
    </div>
   </section>
  </div>
 );
}
