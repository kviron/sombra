import {useEffect, useState} from 'react';
import {subscribeWallpaperWebStats, type WallpaperWebStats} from '@/entities/wallpaper';
import {useWallpaperPlayback} from '@/app/providers/ThemeProvider/lib/wallpaper-playback';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';

export function TitleBarWallpaperStats() {
 const {showRenderStats} = useWallpaperPlayback();
 const [stats, setStats] = useState<WallpaperWebStats | null>(null);
 useEffect(() => {
  if (!showRenderStats) return;
  let timeout: ReturnType<typeof setTimeout>;
  const clear = () => {
   clearTimeout(timeout);
   setStats(null);
  };
  const dispose = subscribeWallpaperWebStats(value => {
   clearTimeout(timeout);
   setStats(value);
   if (value) timeout = setTimeout(clear, 1800);
  });
  document.addEventListener('visibilitychange', clear);
  return () => {
   dispose();
   clear();
   document.removeEventListener('visibilitychange', clear);
  };
 }, [showRenderStats]);
 if (!showRenderStats) return null;
 return (
  <Tooltip>
   <TooltipTrigger
    render={
     <span tabIndex={0} className="text-muted-foreground mr-1 truncate text-xs whitespace-nowrap tabular-nums" />
    }
   >
    {stats ? `${stats.fps} FPS · ${stats.width}×${stats.height}` : '— FPS · —'}
   </TooltipTrigger>
   <TooltipContent side="bottom">
    {stats
     ? `Подтверждённые кадры веб-обоев и их фактическое разрешение. Режим: ${stats.backend}.`
     : 'Нет измерения. Данные доступны для воспроизводимых веб-обоев; статичные фоны, видео и сцены не измеряются.'}
   </TooltipContent>
  </Tooltip>
 );
}
