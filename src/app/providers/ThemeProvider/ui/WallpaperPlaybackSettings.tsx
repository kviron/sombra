import {Button} from '@/shared/ui/button';
import {defaultWallpaperPlayback, setWallpaperPlayback, useWallpaperPlayback} from '../lib/wallpaper-playback';

const fields = [
 ['brightness', 'Яркость фона'],
 ['saturation', 'Насыщенность фона']
] as const;

export function WallpaperPlaybackSettings() {
 const playback = useWallpaperPlayback();
 return (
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
    onClick={() => setWallpaperPlayback(defaultWallpaperPlayback)}
   >
    Сбросить цвет обоев
   </Button>
  </fieldset>
 );
}
