import {useState} from 'react';
import {Play, Volume2, VolumeX} from 'lucide-react';
import type {GifItem} from '@/shared/types/gifs';
import {Button} from '@/shared/ui/button';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {cn} from '@/shared/lib';
import {useClipPlayback} from '../model/use-clip-playback';

/** Shared by sent messages and the media picker. Sound buttons never send a clip. */
export function ClipCard({
 item,
 disabled = false,
 onSelect,
 onError,
 className
}: {
 item: GifItem;
 disabled?: boolean;
 onSelect?: () => void;
 onError?: () => void;
 className?: string;
}) {
 const playback = useClipPlayback();
 const [failed, setFailed] = useState(false);
 const locked = disabled || failed;
 const soundLabel = playback.muted ? 'Включить звук во всех клипах' : 'Выключить звук во всех клипах';
 return (
  <div
   data-slot="clip-card"
   className={cn('relative isolate overflow-hidden rounded-md bg-black/10', className)}
   style={{aspectRatio: item.width > 0 && item.height > 0 ? `${item.width} / ${item.height}` : '4 / 3'}}
   onPointerEnter={event => {
    if (!locked && event.pointerType !== 'touch') playback.activate();
   }}
   onPointerLeave={event => {
    if (event.pointerType !== 'touch') playback.stop();
   }}
   onFocusCapture={() => {
    if (!locked) playback.activate();
   }}
   onBlurCapture={event => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) playback.stop();
   }}
  >
   <button
    type="button"
    className="focus-visible:outline-ring absolute inset-0 block size-full cursor-pointer rounded-md outline-offset-[-2px] focus-visible:outline-2 disabled:cursor-default"
    aria-label={onSelect ? `Отправить клип: ${item.title}` : `Воспроизвести клип: ${item.title}`}
    disabled={locked}
    onClick={() => {
     if (onSelect) onSelect();
     else playback.start();
    }}
   >
    <video
     ref={playback.video}
     className="pointer-events-none block size-full object-cover"
     src={item.video}
     poster={item.previewType === 'image' ? item.preview : undefined}
     width={item.width || undefined}
     height={item.height || undefined}
     aria-label={item.title}
     loop
     muted={playback.muted}
     playsInline
     preload="none"
     onError={() => {
      setFailed(true);
      playback.stop();
      onError?.();
     }}
    />
    {playback.playing && playback.blocked && (
     <span className="absolute inset-0 grid place-items-center bg-black/20 text-white">
      <Play size={28} />
     </span>
    )}
   </button>
   <TooltipLabel content={soundLabel}>
    <Button
     type="button"
     variant="ghost"
     size="icon-sm"
     className="absolute right-2 bottom-2 z-10 rounded-full bg-black/60 text-white hover:bg-black/80 hover:text-white"
     disabled={locked}
     aria-label={soundLabel}
     aria-pressed={!playback.muted}
     onClick={event => {
      event.stopPropagation();
      playback.toggleSound();
     }}
    >
     {playback.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
    </Button>
   </TooltipLabel>
   {failed && (
    <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/60 text-xs text-white">
     Клип недоступен
    </span>
   )}
  </div>
 );
}
