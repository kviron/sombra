import {TooltipLabel} from '@/shared/ui/tooltip';
import {Button} from '@/shared/ui/button';
import {Card} from '@/shared/ui/card';
import {Input} from '@/shared/ui/input';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {Slider} from '@/shared/ui/slider';
import {useEffect, useId, useRef, useState} from 'react';
import {ListMusic, Music2, Pause, Play, Plus, Shuffle, SkipForward, Square, Volume2} from 'lucide-react';
import {Popover} from 'radix-ui';
import type {MusicTrack} from '@/shared/types';
import type {RoomMusicModel} from '../model/use-room-music';
import './room-music.css';

export type RoomMusicControls = Pick<
 RoomMusicModel,
 | 'track'
 | 'queue'
 | 'playing'
 | 'elapsed'
 | 'trackTime'
 | 'run'
 | 'volume'
 | 'setVolume'
 | 'loadingPrivate'
 | 'privateFailure'
 | 'retryAudio'
 | 'blocked'
 | 'enableAudio'
 | 'queuePage'
 | 'hasMore'
 | 'addDisabled'
 | 'addTrack'
 | 'link'
 | 'setLink'
 | 'limit'
 | 'setLimit'
 | 'pending'
 | 'error'
> & {statusText: (joined: boolean) => string};

function TrackDetails({track, description}: {track?: MusicTrack | null; description?: string}) {
 return (
  <div className="flex min-w-0 flex-1 items-center gap-2.5">
   <span className="bg-muted text-muted-foreground relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-md">
    <Music2 className="size-4" aria-hidden="true" />
    {track?.coverUrl && (
     <img
      key={track.coverUrl}
      className="absolute inset-0 size-full object-cover"
      src={track.coverUrl}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={event => {
       event.currentTarget.hidden = true;
      }}
     />
    )}
   </span>
   <div className="min-w-0">
    <TooltipLabel content={track?.title}>
     <strong className="block truncate text-sm">{track?.title ?? 'Сейчас ничего не играет'}</strong>
    </TooltipLabel>
    <TooltipLabel content={track?.artist}>
     <span className="text-muted-foreground block truncate text-xs">
      {track?.artist ?? description ?? 'Исполнитель неизвестен'}
     </span>
    </TooltipLabel>
   </div>
  </div>
 );
}

function TrackProgress({music, duration}: {music: RoomMusicControls; duration: number}) {
 const [, tick] = useState(0);
 useEffect(() => {
  if (!music.playing) return;
  const timer = setInterval(() => tick(value => value + 1), 500);
  return () => clearInterval(timer);
 }, [music.playing]);
 const elapsed = music.elapsed();
 return (
  <div className="text-muted-foreground flex items-center gap-2 text-xs tabular-nums">
   <span>{music.trackTime(elapsed)}</span>
   <progress
    className="accent-primary min-w-0 flex-1"
    aria-label="Позиция воспроизведения"
    value={elapsed}
    max={Math.max(1, duration)}
   />
   <span>{music.trackTime(duration)}</span>
  </div>
 );
}

export function RoomMusicControl({
 music,
 joined,
 compact = false
}: {
 music: RoomMusicControls;
 joined: boolean;
 compact?: boolean;
}) {
 const [open, setOpen] = useState<'hover' | 'pinned' | null>(null);
 const panelId = useId();
 const root = useRef<HTMLDivElement>(null);
 const trigger = useRef<HTMLButtonElement>(null);
 const playing = joined && music.playing;
 const label = playing ? 'Музыка в комнате · играет' : 'Музыка в комнате';

 useEffect(() => {
  if (compact || !open) return;
  function dismissOutside(event: PointerEvent) {
   if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
  }
  function dismissOnEscape(event: KeyboardEvent) {
   if (event.key !== 'Escape' || event.defaultPrevented) return;
   if (root.current?.contains(document.activeElement)) trigger.current?.focus();
   setOpen(null);
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('keydown', dismissOnEscape);
  return () => {
   document.removeEventListener('pointerdown', dismissOutside);
   document.removeEventListener('keydown', dismissOnEscape);
  };
 }, [compact, open]);

 const button = (
  <Button
   ref={trigger}
   type="button"
   variant={compact ? 'secondary' : 'ghost'}
   size={compact ? 'sm' : 'icon-lg'}
   className={compact ? 'relative isolate w-full min-w-0 overflow-hidden px-0' : 'relative isolate overflow-hidden'}
   aria-label={label}
   aria-expanded={open !== null}
   aria-controls={compact ? undefined : panelId}
   onPointerEnter={
    compact
     ? undefined
     : event => {
        if (event.pointerType === 'mouse') setOpen(current => current ?? 'hover');
       }
   }
   onClick={compact ? undefined : () => setOpen(current => (current === 'pinned' ? null : 'pinned'))}
  >
   {playing && (
    <span className="room-music-meter" aria-hidden="true">
     <span />
     <span />
     <span />
     <span />
     <span />
    </span>
   )}
   <MotionIcon icon={Music2} size={compact ? 16 : undefined} />
  </Button>
 );

 if (compact) {
  return (
   <Popover.Root open={open === 'pinned'} onOpenChange={opened => setOpen(opened ? 'pinned' : null)}>
    <TooltipLabel content={label}>
     <Popover.Trigger asChild>{button}</Popover.Trigger>
    </TooltipLabel>
    <Popover.Portal>
     <Popover.Content
      side="top"
      align="start"
      sideOffset={10}
      collisionPadding={12}
      aria-label="Музыка в комнате"
      className="z-[65] w-[min(24rem,calc(100vw-1.5rem))] bg-transparent outline-none"
     >
      <RoomMusic music={music} joined={joined} visible />
     </Popover.Content>
    </Popover.Portal>
   </Popover.Root>
  );
 }

 return (
  <div
   ref={root}
   data-music-open={open || undefined}
   onPointerLeave={() => setOpen(current => (current === 'hover' ? null : current))}
  >
   <TooltipLabel content={label}>{button}</TooltipLabel>
   <div
    id={panelId}
    hidden={!open}
    className="absolute bottom-[calc(100%-7px)] left-1/2 w-[min(28rem,calc(100cqw-1.5rem))] -translate-x-1/2 pb-[15px]"
    onPointerDown={() => setOpen('pinned')}
   >
    <RoomMusic music={music} joined={joined} visible={open !== null} />
   </div>
  </div>
 );
}

function RoomMusic({music, joined, visible}: {music: RoomMusicControls; joined: boolean; visible: boolean}) {
 const [expanded, setExpanded] = useState(true);
 const [pageSize, setPageSize] = useState(40);
 const queueId = useId();
 const track = joined ? music.track : null;
 const queue = joined ? music.queue : [];

 return (
  <Card
   size="sm"
   className="glass-raised glass-readable bg-glass-raised text-popover-foreground ring-glass-line max-h-[min(28rem,calc(100cqh-5rem))] w-full gap-3 overflow-y-auto p-3.5 text-start shadow-md"
   aria-label="Музыка в комнате"
  >
   <TrackDetails track={track} description={track ? undefined : music.statusText(joined)} />
   {track && (
    <>
     {visible && <TrackProgress music={music} duration={track.durationMs} />}
     <div className="flex flex-wrap items-center gap-1">
      <TooltipLabel content={music.playing ? 'Пауза' : 'Продолжить'}>
       <Button
        type="button"
        size="icon-sm"
        aria-label={music.playing ? 'Пауза' : 'Продолжить'}
        disabled={music.pending}
        onClick={() => void music.run(music.playing ? 'pause' : 'resume')}
       >
        {music.playing ? <Pause /> : <Play />}
       </Button>
      </TooltipLabel>
      <TooltipLabel content="Следующий трек">
       <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Следующий трек"
        disabled={music.pending}
        onClick={() => void music.run('skip')}
       >
        <SkipForward />
       </Button>
      </TooltipLabel>
      <TooltipLabel content="Перемешать очередь">
       <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Перемешать очередь"
        disabled={music.pending || queue.length < 2}
        onClick={() => void music.run('shuffle')}
       >
        <Shuffle />
       </Button>
      </TooltipLabel>
      <TooltipLabel content="Остановить и очистить очередь">
       <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Остановить и очистить очередь"
        disabled={music.pending}
        onClick={() => void music.run('stop')}
       >
        <Square />
       </Button>
      </TooltipLabel>
      <div className="text-muted-foreground ml-2 flex min-w-20 flex-1 items-center gap-2">
       <Volume2 className="size-4 shrink-0" aria-hidden="true" />
       <Slider
        aria-label="Громкость музыки для вас"
        max={100}
        value={[music.volume]}
        onValueChange={([volume]) => music.setVolume(volume)}
       />
      </div>
     </div>
    </>
   )}
   {music.loadingPrivate && <small role="status">Загружаем аудио комнаты…</small>}
   {music.privateFailure && (
    <div role="alert" className="text-destructive text-xs">
     {music.privateFailure}{' '}
     <Button type="button" variant="ghost" size="xs" onClick={music.retryAudio}>
      Повторить
     </Button>
    </div>
   )}
   {track && music.blocked && music.playing && !music.loadingPrivate && !music.privateFailure && (
    <Button variant="outline" size="sm" type="button" onClick={music.enableAudio}>
     Включить звук на этом устройстве
    </Button>
   )}
   <div className="grid gap-1.5 border-t pt-2">
    <Button
     type="button"
     variant="ghost"
     size="sm"
     className="justify-start"
     aria-expanded={expanded}
     aria-controls={queueId}
     onClick={() => setExpanded(value => !value)}
    >
     <ListMusic /> Очередь <span className="text-muted-foreground tabular-nums">{queue.length}</span>
    </Button>
    <div id={queueId} hidden={!expanded}>
     {queue.length ? (
      <div className="max-h-44 overflow-auto">
       <ol className="grid gap-1" aria-label="Следующие треки">
        {music.queuePage(pageSize).map(item => (
         <li key={item.id} className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-0.5">
          <TrackDetails track={item} />
          <span className="text-muted-foreground text-xs tabular-nums">{music.trackTime(item.durationMs)}</span>
         </li>
        ))}
       </ol>
       {music.hasMore(pageSize) && (
        <Button type="button" size="sm" variant="ghost" onClick={() => setPageSize(n => n + 40)}>
         Показать ещё
        </Button>
       )}
      </div>
     ) : (
      <span className="text-muted-foreground px-2 text-xs">В очереди пока нет треков.</span>
     )}
    </div>
   </div>
   <form
    className="flex flex-wrap items-end gap-2"
    onSubmit={event => {
     event.preventDefault();
     if (!music.addDisabled(joined)) void music.addTrack();
    }}
   >
    <label className="text-muted-foreground grid min-w-28 flex-1 gap-1 text-xs">
     Ссылка
     <Input
      placeholder="Трек или плейлист"
      value={music.link}
      maxLength={2048}
      onChange={event => music.setLink(event.target.value)}
      disabled={music.pending}
     />
    </label>
    <label className="text-muted-foreground grid w-16 gap-1 text-xs">
     Треков
     <Input
      type="number"
      min={1}
      max={1000}
      required
      value={music.limit}
      onChange={event => music.setLimit(event.target.value)}
      disabled={music.pending}
     />
    </label>
    <TooltipLabel content="Добавить в очередь">
     <Button
      type="submit"
      variant="secondary"
      size="icon"
      aria-label="Добавить в очередь"
      disabled={music.addDisabled(joined)}
     >
      <Plus />
     </Button>
    </TooltipLabel>
   </form>
   {music.error && (
    <span role="alert" className="text-destructive text-xs">
     {music.error}
    </span>
   )}
  </Card>
 );
}
