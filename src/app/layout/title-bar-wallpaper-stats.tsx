import {useEffect, useState} from 'react';
import {subscribeWallpaperWebStats, type WallpaperWebStats} from '@/entities/wallpaper';
import {useWallpaperPlayback} from '@/app/providers/ThemeProvider/lib/wallpaper-playback';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';

const ms = (us: number) => (us / 1000).toFixed(1);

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
     ? stats.backend === 'Scene'
       ? 'Частота отрисовки сцены и размер её холста.'
       : stats.backend === 'Video'
         ? 'Подтверждённые кадры видео и фактическое разрешение.'
         : `Подтверждённые кадры веб-обоев и их фактическое разрешение. Режим: ${stats.backend}.`
     : 'Нет данных о кадрах. Для статичных, приостановленных или неподдерживаемых обоев измерение недоступно.'}
    {stats?.producer && (
     <div className="mt-1">
      Захват WGC: {stats.producer.fps} FPS · считывание GPU → CPU (p95, мс): {ms(stats.producer.readbackP95Us)}
     </div>
    )}
    {stats?.p95 && (
     <div className="mt-1">
      p95, мс: запрос → подтверждение {ms(stats.p95.requestUs)} · пауза до нового запроса {ms(stats.p95.idleUs)}
      <br />
      Этапы: ожидание кадра {ms(stats.p95.captureUs)} · передача {ms(stats.p95.postUs)} · Canvas{' '}
      {ms(stats.p95.canvasUs)} · подтверждение {ms(stats.p95.ackUs)} · указатель {ms(stats.p95.pointerUs)}
      <br />
      Передача: прозрачность {ms(stats.p95.alphaUs)} · очередь UI {ms(stats.p95.dispatchUs)} · копия{' '}
      {ms(stats.p95.copyUs)} · WebView {ms(stats.p95.scriptPostUs)}
     </div>
    )}
   </TooltipContent>
  </Tooltip>
 );
}
