import {TooltipLabel} from '@/shared/ui/tooltip';
import {PhoneOff, Radio, Video, VideoOff} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {MotionIcon} from '@/shared/ui/motion-icon';
import type {Voice} from '../model/use-voice';
import type {RoomMusicModel} from '../model/use-room-music';
import {RoomMusicControl} from './room-music';
import {PresentationControl} from './presentation-control';
import './voice-connection-panel.css';

export function VoiceConnectionPanel({
 voice,
 roomName,
 music
}: {
 voice: Voice;
 roomName: string;
 music?: RoomMusicModel;
}) {
 return (
  <section aria-label="Голосовая связь" className="bg-card/75 grid shrink-0 gap-2 border-t px-2.5 py-2">
   <div className="flex min-w-0 items-center gap-2">
    <span className="bg-primary/10 text-primary grid size-8 shrink-0 place-items-center rounded-lg">
     <Radio aria-hidden="true" className="size-4" />
    </span>
    <div className="min-w-0 flex-1">
     <p className="text-primary text-xs font-semibold">Голосовая связь</p>
     <TooltipLabel content={roomName}>
      <p className="text-muted-foreground truncate text-xs">{roomName}</p>
     </TooltipLabel>
    </div>
    <TooltipLabel content="Отключиться">
     <Button
      type="button"
      variant="destructive"
      size="icon-sm"
      aria-label="Отключиться от голосовой комнаты"
      onClick={voice.leave}
     >
      <MotionIcon icon={PhoneOff} size={16} />
     </Button>
    </TooltipLabel>
   </div>
   <div className="voice-connection-actions grid auto-cols-fr grid-flow-col gap-1.5">
    {music && <RoomMusicControl key={voice.room} music={music} joined compact />}
    <TooltipLabel
     content={
      voice.audioOnly ? 'В этой комнате доступен только звук' : voice.camera ? 'Выключить камеру' : 'Включить камеру'
     }
    >
     <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={voice.busy || voice.audioOnly || voice.presenting}
      aria-label="Камера"
      aria-pressed={voice.camera}
      onClick={() => void voice.toggleCamera()}
     >
      <MotionIcon icon={voice.camera ? Video : VideoOff} size={16} />
     </Button>
    </TooltipLabel>
    <PresentationControl voice={voice} compact />
   </div>
  </section>
 );
}
