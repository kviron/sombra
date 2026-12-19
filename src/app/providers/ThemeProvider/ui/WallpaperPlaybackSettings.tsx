import {Button} from '@/shared/ui/button';
import {defaultWallpaperPlayback, setWallpaperPlayback, useWallpaperPlayback} from '../lib/wallpaper-playback';

const fields = [
 ['brightness', 'Яркость фона'],
 ['saturation', 'Насыщенность фона']
] as const;

export function WallpaperPlaybackSettings() {
 const playback = useWallpaperPlayback();
 return (
  <div className="grid min-w-0 gap-4">
   <fieldset className="grid min-w-0 gap-2">
    <legend className="text-sm font-medium">Цвет обоев</legend>
    <p className="text-muted-foreground text-xs">Меняет картинку и видео, не меняя цвет стекла или текста.</p>
    {fields.map(([key, title]) => (
     <label key={key} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-xs">
      <span>{title}</span>
      <output aria-hidden="true">{playback[key]}%</output>
      <input
       aria-label={title}
       aria-valuetext={`${playback[key]}%`}
       type="range"
       min={0}
       max={150}
       className="col-span-2 w-full accent-current"
       value={playback[key]}
       onChange={event => setWallpaperPlayback({...playback, [key]: event.currentTarget.valueAsNumber})}
      />
     </label>
    ))}
    <Button
     type="button"
     className="justify-self-start"
     variant="ghost"
     size="sm"
     disabled={fields.every(([key]) => playback[key] === defaultWallpaperPlayback[key])}
     onClick={() =>
      setWallpaperPlayback({
       ...playback,
       brightness: defaultWallpaperPlayback.brightness,
       saturation: defaultWallpaperPlayback.saturation
      })
     }
    >
     Сбросить цвет обоев
    </Button>
   </fieldset>
   <fieldset className="grid min-w-0 gap-2">
    <legend className="text-sm font-medium">Воспроизведение видеообоев</legend>
    <label className="flex flex-wrap items-center justify-between gap-2 text-xs">
     Частота обновления
     <select
      value={playback.frameRate}
      className="border-input bg-background rounded-md border px-2 py-1 text-xs"
      onChange={event => {
       const rate = Number(event.currentTarget.value);
       if (rate === 0 || rate === 15 || rate === 30 || rate === 60) {
        setWallpaperPlayback({...playback, frameRate: rate});
       }
      }}
     >
      <option value={0}>Как в файле</option>
      <option value={15}>До 15 кадров/с</option>
      <option value={30}>До 30 кадров/с</option>
      <option value={60}>До 60 кадров/с</option>
     </select>
    </label>
    <p className="text-muted-foreground text-xs">
     Лимит влияет на отрисовку, но не снижает частоту декодирования. В этом режиме большие кадры уменьшаются. Если
     браузер не поддерживает ограничение, видео воспроизводится как в файле.
    </p>
    <label className="flex items-center gap-2 text-xs">
     <input
      type="checkbox"
      checked={playback.pauseWhenInactive}
      className="accent-current"
      onChange={event => setWallpaperPlayback({...playback, pauseWhenInactive: event.currentTarget.checked})}
     />
     Пауза в неактивном окне
    </label>
   </fieldset>
  </div>
 );
}
