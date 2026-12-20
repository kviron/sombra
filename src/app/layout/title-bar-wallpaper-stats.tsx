import {useEffect, useId, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown} from 'lucide-react';
import {subscribeWallpaperWebStats, type WallpaperWebStats} from '@/entities/wallpaper';
import {useWallpaperPlayback} from '@/app/providers/ThemeProvider/lib/wallpaper-playback';
import {Button} from '@/shared/ui/button';
import {cn} from '@/shared/lib';

const ms = (us: number) => (us / 1000).toFixed(1);
const backendLabel = {WGC: 'WGC', PNG: 'PNG', Video: 'Видео', Scene: 'Сцена'};
const panelLabel = 'Статистика обоев';
type Metric = {label: string; value: string | number; unit?: string};

function MetricList({rows, columns = false}: {rows: Metric[]; columns?: boolean}) {
 return (
  <dl className={cn('grid gap-x-5 gap-y-0.5', columns && 'min-[440px]:grid-cols-2')}>
   {rows.map(({label, value, unit}) => (
    <div key={label} className="flex min-w-0 items-baseline justify-between gap-2">
     <dt className="text-popover-foreground/85">{label}</dt>
     <dd className="text-right font-medium whitespace-nowrap tabular-nums">
      {value}
      {unit && <span className="text-popover-foreground/75 font-normal"> {unit}</span>}
     </dd>
    </div>
   ))}
  </dl>
 );
}

function Details({id, stats}: {id: string; stats: WallpaperWebStats | null}) {
 const timing = stats?.p95;
 const rows: Metric[] = [
  {label: 'Кадры в Sombra', value: stats?.fps ?? '—', unit: 'FPS'},
  {label: 'Разрешение', value: stats ? `${stats.width}×${stats.height}` : '—'},
  {label: 'Режим', value: stats ? backendLabel[stats.backend] : '—'}
 ];
 if (stats?.producer) {
  rows.push(
   {label: 'Захват WGC', value: stats.producer.fps, unit: 'FPS'},
   {label: 'Чтение GPU → CPU, p95', value: ms(stats.producer.readbackP95Us), unit: 'мс'}
  );
 }
 // The portal lets the glass sample the scene below the titlebar's backdrop root.
 // This read-only overlay must stay click-through, even over its own bounds.
 return createPortal(
  <section
   id={id}
   aria-label={panelLabel}
   className="glass-raised border-glass-line text-popover-foreground pointer-events-none fixed top-[calc(var(--sombra-titlebar-bottom,var(--title-bar-height))+0.375rem)] right-2 z-30 w-96 max-w-[calc(100vw-1rem)] rounded-xl border bg-[color-mix(in_oklab,var(--glass-raised)_72%,var(--popover))] p-3 text-xs leading-snug shadow-md"
  >
   <MetricList rows={rows} />
   {timing && (
    <div className="border-glass-line mt-2.5 border-t pt-2">
     <h2 className="mb-1.5 font-semibold">Задержки, p95</h2>
     <MetricList
      columns
      rows={[
       {label: 'Запрос → ACK', value: ms(timing.requestUs), unit: 'мс'},
       {label: 'Пауза до запроса', value: ms(timing.idleUs), unit: 'мс'},
       {label: 'Ожидание кадра', value: ms(timing.captureUs), unit: 'мс'},
       {label: 'Передача кадра', value: ms(timing.postUs), unit: 'мс'},
       {label: 'Canvas', value: ms(timing.canvasUs), unit: 'мс'},
       {label: 'Подтверждение', value: ms(timing.ackUs), unit: 'мс'},
       {label: 'Указатель', value: ms(timing.pointerUs), unit: 'мс'},
       {label: 'Прозрачность', value: ms(timing.alphaUs), unit: 'мс'},
       {label: 'Очередь UI', value: ms(timing.dispatchUs), unit: 'мс'},
       {label: 'Копирование', value: ms(timing.copyUs), unit: 'мс'},
       {label: 'WebView', value: ms(timing.scriptPostUs), unit: 'мс'}
      ]}
     />
    </div>
   )}
  </section>,
  document.body
 );
}

function WallpaperStatsDisclosure() {
 const [open, setOpen] = useState(false);
 const panelId = useId();
 const [stats, setStats] = useState<WallpaperWebStats | null>(null);
 useEffect(() => {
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
   clearTimeout(timeout);
   document.removeEventListener('visibilitychange', clear);
  };
 }, []);
 useEffect(() => {
  if (!open) return;
  const closeOnEscape = (event: KeyboardEvent) => {
   if (event.key === 'Escape' && !event.defaultPrevented) setOpen(false);
  };
  window.addEventListener('keydown', closeOnEscape);
  return () => window.removeEventListener('keydown', closeOnEscape);
 }, [open]);
 return (
  <>
   <Button
    type="button"
    size="xs"
    variant="ghost"
    className="glass-paper-control text-muted-foreground min-w-0 shrink tabular-nums"
    aria-label={panelLabel}
    aria-expanded={open}
    aria-controls={open ? panelId : undefined}
    onClick={() => setOpen(previous => !previous)}
   >
    <span className="truncate">
     {stats?.fps ?? '—'} FPS
     <span className="max-[480px]:hidden">{stats ? ` · ${stats.width}×${stats.height}` : ' · —'}</span>
    </span>
    <ChevronDown aria-hidden="true" className={cn('size-3', open && 'rotate-180')} />
   </Button>
   {open && <Details id={panelId} stats={stats} />}
  </>
 );
}

export function TitleBarWallpaperStats() {
 const {showRenderStats} = useWallpaperPlayback();
 return showRenderStats ? <WallpaperStatsDisclosure /> : null;
}
