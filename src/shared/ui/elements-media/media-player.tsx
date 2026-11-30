import {TooltipLabel} from '@/shared/ui/tooltip';
import {Slider} from '@/shared/ui/slider';
// assistant-ui Elements MediaPlayer (MIT). Source commit 076de9eaf1b5f0f1fb6fb359c5e5d68770cae65c.
// https://github.com/assistant-ui/assistant-ui/blob/076de9eaf1b5f0f1fb6fb359c5e5d68770cae65c/packages/ui/src/components/react/assistant-ui/elements/media-player.tsx
// Sombra keeps the upstream geometry and behaviour; colours resolve through the Sombra theme tokens.
import {useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject} from 'react';
import {PauseIcon, PlayIcon} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import {wavePeaks} from '@/shared/lib/voice-message';
import {inkButton, paper} from '@/shared/ui/elements-composer';

// Upstream exports this token from its surfaces module; Sombra keeps it next to the player.
const mono = 'font-mono text-[11px] tracking-tight';

export type AudioPlaybackControl = {
 playing: boolean;
 currentTime: number;
 duration?: number | undefined;
 onToggle: () => void;
 onSeek: (time: number) => void;
};

export interface AudioPlayerProps extends Omit<ComponentProps<'div'>, 'children'> {
 src?: string;
 title?: string | undefined;
 artwork?: string | undefined;
 durationMs?: number | undefined;
 voiceMessage?: boolean;
 voiceFooter?: ReactNode;
 playbackControl?: AudioPlaybackControl | undefined;
 /** Sombra: lets the message card fall back to an ordinary file card. */
 onPlaybackError?: (() => void) | undefined;
 /** Sombra: keeps the decoded blob pinned while the file is actually playing. */
 onPlaybackStateChange?: ((playing: boolean) => void) | undefined;
}

function formatDuration(seconds: number): string {
 const wholeSeconds = Math.max(0, Math.floor(seconds));
 const minutes = Math.floor(wholeSeconds / 60);
 const remainingSeconds = wholeSeconds % 60;
 return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
}

function useMediaDuration(
 mediaRef: RefObject<HTMLMediaElement | null>,
 src: string | undefined,
 durationMs?: number | undefined
) {
 const [metadata, setMetadata] = useState<{src: string | undefined; duration?: number}>({
  src
 });

 // A server-rendered media element can load metadata before hydration attaches onLoadedMetadata.
 useEffect(() => {
  const media = mediaRef.current;
  if (!media || media.readyState < HTMLMediaElement.HAVE_METADATA) return;
  if (Number.isFinite(media.duration) && media.duration >= 0) {
   setMetadata({src, duration: media.duration});
  }
 }, [mediaRef, src]);
 const fallbackDuration =
  durationMs !== undefined && Number.isFinite(durationMs) ? Math.max(0, durationMs / 1000) : undefined;

 return {
  duration: metadata.src === src ? (metadata.duration ?? fallbackDuration) : fallbackDuration,
  setDurationFromMetadata: (duration: number) => {
   if (Number.isFinite(duration) && duration >= 0) {
    setMetadata({src, duration});
   }
  }
 };
}

export function AudioPlayer({
 src,
 title,
 artwork,
 durationMs,
 voiceMessage,
 voiceFooter,
 playbackControl,
 onPlaybackError,
 onPlaybackStateChange,
 className,
 ...props
}: AudioPlayerProps) {
 const audioRef = useRef<HTMLAudioElement>(null);
 const [waveform, setWaveform] = useState<{src: string; peaks: number[]}>();
 useEffect(() => {
  if (!voiceMessage || !src) return;
  const controller = new AbortController();
  void fetch(src, {signal: controller.signal})
   .then(response => response.arrayBuffer())
   .then(bytes => {
    if (!controller.signal.aborted) setWaveform({src, peaks: wavePeaks(bytes)});
   })
   .catch(() => {});
  return () => controller.abort();
 }, [src, voiceMessage]);
 const errorNotify = useRef(onPlaybackError);
 const playbackNotify = useRef(onPlaybackStateChange);
 const [playback, setPlayback] = useState({
  src,
  currentTime: 0,
  playing: false,
  hasError: false
 });
 const {duration: localDuration, setDurationFromMetadata} = useMediaDuration(audioRef, src, durationMs);
 const duration = playbackControl?.duration ?? localDuration;
 const playbackState = playback.src === src ? playback : {src, currentTime: 0, playing: false, hasError: false};
 const {hasError} = playbackState;
 const currentTime = playbackControl?.currentTime ?? playbackState.currentTime;
 const playing = playbackControl?.playing ?? playbackState.playing;
 const update = (patch: Partial<Omit<typeof playback, 'src'>>) =>
  setPlayback(current => ({
   ...(current.src === src ? current : {src, currentTime: 0, playing: false, hasError: false}),
   ...patch
  }));
 const displayTitle = title ?? 'Audio';
 const playbackLabel = title ? ` ${title}` : ' audio';
 const durationLabel = duration === undefined ? '--:--' : formatDuration(duration);
 const peaks = voiceMessage && waveform?.src === src ? waveform?.peaks : undefined;
 const peakScale = Math.max(0.05, ...(peaks ?? []));
 const progress = duration ? currentTime / duration : 0;

 useEffect(() => {
  errorNotify.current = onPlaybackError;
  playbackNotify.current = onPlaybackStateChange;
 }, [onPlaybackError, onPlaybackStateChange]);

 useEffect(() => {
  if (audioRef.current?.error) {
   setPlayback({src, currentTime: 0, playing: false, hasError: true});
   errorNotify.current?.();
  }
 }, [src]);

 const togglePlayback = () => {
  if (playbackControl) {
   playbackControl.onToggle();
   return;
  }
  const audio = audioRef.current;
  if (!audio || hasError || !src) return;

  if (playing) {
   audio.pause();
   update({playing: false});
   playbackNotify.current?.(false);
   return;
  }

  void audio.play().then(
   () => update({playing: true}),
   () => {
    update(audio.error ? {hasError: true, playing: false} : {playing: false});
    if (audio.error) {
     errorNotify.current?.();
     playbackNotify.current?.(false);
    }
   }
  );
 };

 return (
  <div
   data-slot="audio-player"
   data-voice-message={voiceMessage || undefined}
   className={cn(
    !voiceMessage && paper,
    'flex w-full max-w-md items-center gap-3 rounded-2xl p-3',
    voiceMessage && 'gap-2 p-1',
    className
   )}
   {...props}
  >
   {artwork ? <img src={artwork} alt="" className="size-10 shrink-0 rounded-lg object-cover" /> : null}
   <button
    type="button"
    aria-label={
     voiceMessage
      ? playing
        ? 'Приостановить голосовое сообщение'
        : 'Воспроизвести голосовое сообщение'
      : `${playing ? 'Pause' : 'Play'}${playbackLabel}`
    }
    disabled={hasError || (!src && !playbackControl)}
    onClick={togglePlayback}
    className={cn(
     inkButton,
     'flex size-9 shrink-0 items-center justify-center rounded-full disabled:cursor-default disabled:opacity-40',
     voiceMessage && 'bg-black/25 text-inherit hover:bg-black/40 dark:bg-white/15 dark:hover:bg-white/25'
    )}
   >
    {playing ? <PauseIcon aria-hidden className="size-4" /> : <PlayIcon aria-hidden className="ml-0.5 size-4" />}
   </button>
   <div className="flex min-w-0 grow basis-16 flex-col gap-1.5">
    {!voiceMessage && (
     <TooltipLabel content={title}>
      <span className="truncate text-[13.5px] font-medium">{displayTitle}</span>
     </TooltipLabel>
    )}
    <div className="relative">
     {!!peaks?.length && (
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center gap-px">
       {peaks.map((peak, index) => (
        <span
         key={index}
         className={cn(
          'min-w-0 flex-1 rounded-full bg-current',
          (index + 0.5) / peaks.length <= progress ? 'opacity-100' : 'opacity-35'
         )}
         style={{height: `${Math.max(2, 20 * Math.sqrt(peak / peakScale))}px`}}
        />
       ))}
      </div>
     )}
     <Slider
      min={0}
      max={duration || 1}
      step={0.1}
      value={[Math.min(currentTime, duration ?? 0)]}
      aria-label={voiceMessage ? 'Позиция в голосовом сообщении' : 'Seek'}
      aria-valuetext={`${formatDuration(currentTime)} ${voiceMessage ? 'из' : 'of'} ${durationLabel}`}
      disabled={hasError || !src || !duration}
      onValueChange={([nextTime]) => {
       if (!Number.isFinite(nextTime)) return;
       const resolvedTime = Math.min(nextTime, duration ?? nextTime);
       if (playbackControl) playbackControl.onSeek(resolvedTime);
       else if (audioRef.current) audioRef.current.currentTime = resolvedTime;
       update({currentTime: resolvedTime});
      }}
      className={cn(
       'h-6',
       !!peaks?.length &&
        '[&_[data-slot=slider-thumb]]:opacity-0 [&_[data-slot=slider-thumb]:focus-visible]:opacity-100 [&_[data-slot=slider-track]]:opacity-0'
      )}
     />
    </div>
    {voiceMessage && (
     <div className="flex min-h-[14px] items-center justify-between gap-1 whitespace-nowrap">
      <span data-slot="audio-player-time" className={cn(mono, 'leading-none tabular-nums opacity-75')}>
       {currentTime > 0 ? `${formatDuration(currentTime)} / ${durationLabel}` : durationLabel}
      </span>
      {voiceFooter}
     </div>
    )}
   </div>
   {!voiceMessage && (
    <span data-slot="audio-player-time" className={cn(mono, 'text-muted-foreground tabular-nums')}>
     {formatDuration(currentTime)}&nbsp;/ {durationLabel}
    </span>
   )}
   {!playbackControl && (
    <audio
     ref={audioRef}
     src={src}
     preload="metadata"
     className="hidden"
     onLoadedMetadata={event => {
      setDurationFromMetadata(event.currentTarget.duration);
     }}
     onTimeUpdate={event => update({currentTime: event.currentTarget.currentTime})}
     onPlay={() => {
      update({playing: true});
      playbackNotify.current?.(true);
     }}
     onPause={() => {
      update({playing: false});
      playbackNotify.current?.(false);
     }}
     onEnded={() => {
      update({playing: false});
      playbackNotify.current?.(false);
     }}
     onError={() => {
      update({hasError: true, playing: false});
      errorNotify.current?.();
      playbackNotify.current?.(false);
     }}
    />
   )}
   {hasError ? (
    <span role="alert" className="text-muted-foreground text-xs">
     {voiceMessage ? 'Не удалось воспроизвести голосовое сообщение' : "Can't play this audio"}
    </span>
   ) : null}
  </div>
 );
}
