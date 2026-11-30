import {useMemo, useState} from 'react';
import {Headphones, HeadphoneOff, Mic, MicOff, PhoneOff, Radio} from 'lucide-react';
import {
 PresentationControl,
 RoomMusicControl,
 VoiceParticipants,
 trackTime,
 type PresentationControls,
 type PresentationDesktop,
 type RoomMusicControls
} from '@/features/voice-room';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {MotionIcon} from '@/shared/ui/motion-icon';
import type {ChatState} from '@/shared/types';
import type {OverlayMusic, OverlayVoice} from '@/shared/types/game-overlay';
import type {DesktopPresentationSource} from '@/shared/types/presentation';
import type {OverlayRequest} from '../../model/use-game-overlay-window';

export function OverlayVoicePanel({
 voice,
 music,
 state,
 title,
 interactive,
 request,
 onError
}: {
 voice: OverlayVoice;
 music?: OverlayMusic;
 state: ChatState;
 title: string;
 interactive: boolean;
 request: OverlayRequest;
 onError: (message: string) => void;
}) {
 const [link, setLink] = useState('');
 const [limit, setLimit] = useState('1');
 const presence = state.voicePresence?.[voice.room];
 const desktop = useMemo<PresentationDesktop>(
  () => ({
   available: () => true,
   sources: async () =>
    (await request({type: 'presentation-sources', room: voice.room})) as DesktopPresentationSource[],
   preview: async sourceId => {
    const frame = await request({type: 'presentation-preview', room: voice.room, sourceId});
    if (typeof frame !== 'string') throw new Error('Превью недоступно.');
    return new Blob([Uint8Array.from(atob(frame), char => char.charCodeAt(0))], {type: 'image/jpeg'});
   }
  }),
  [request, voice.room]
 );
 function action(intent: Parameters<OverlayRequest>[0]) {
  return request(intent)
   .then(() => {})
   .catch(reason => onError(String(reason)));
 }
 const presentation: PresentationControls = {
  ...voice,
  preferences: {presentationQuality: voice.quality},
  startPresentation: async source => {
   try {
    return (await request({type: 'presentation-start', room: voice.room, source})) === true;
   } catch (reason) {
    onError(String(reason));
    return false;
   }
  },
  stopPresentation: () => action({type: 'voice', room: voice.room, op: 'stop-present'}),
  savePreferences: (_, quality) => {
   void action({type: 'presentation-quality', room: voice.room, quality});
  }
 };
 const control: RoomMusicControls | undefined = music && {
  ...music,
  elapsed: () =>
   Math.min(
    music.track?.durationMs || 0,
    music.positionMs + (music.playing ? Math.max(0, Date.now() - music.measuredAt) : 0)
   ),
  trackTime,
  link,
  setLink,
  limit,
  setLimit,
  queuePage: size => music.queue.slice(0, size),
  hasMore: size => music.queue.length > size,
  addDisabled: joined => !joined || !link.trim() || music.pending,
  run: async op => {
   try {
    await request({type: 'music', room: voice.room, op});
    return true;
   } catch (reason) {
    onError(String(reason));
    return false;
   }
  },
  addTrack: async () => {
   try {
    await request({type: 'music', room: voice.room, op: 'add', url: link.trim(), limit: Number(limit)});
    setLink('');
    return true;
   } catch (reason) {
    onError(String(reason));
    return false;
   }
  },
  statusText: () => music.status,
  setVolume: volume => {
   void action({type: 'music-volume', room: voice.room, volume});
  },
  retryAudio: () => {
   void action({type: 'music-audio', room: voice.room, op: 'retry'});
  },
  enableAudio: () => {
   void action({type: 'music-audio', room: voice.room, op: 'enable'});
  }
 };

 return (
  <section className="game-overlay-voice game-overlay-panel" aria-label="Голосовая комната" inert={!interactive}>
   <header className="flex items-center justify-between gap-2">
    <strong className="flex min-w-0 items-center gap-2 text-sm">
     <Radio size={16} className="text-primary shrink-0" />
     <span className="truncate">{title}</span>
    </strong>
    <Badge variant="secondary">В голосе</Badge>
   </header>
   <VoiceParticipants
    voice={{
     ...voice,
     leave: () => {
      void action({type: 'voice', room: voice.room, op: 'leave'});
     },
     setMicVolume: volume => {
      void action({type: 'volume', room: voice.room, user: state.me.id, volume});
     }
    }}
    room={voice.room}
    title={title}
    me={state.me}
    users={state.users}
    presence={presence}
    volumeForUser={user => voice.participantVolumes[user] ?? 100}
    setUserVolume={(user, volume) => {
     void action({type: 'volume', room: voice.room, user, volume});
    }}
   />
   <div className="mt-2 grid grid-cols-5 gap-1 border-t pt-2">
    <Button
     variant="secondary"
     size="sm"
     aria-pressed={voice.muted || voice.deaf}
     aria-label="Микрофон"
     onClick={() => void action({type: 'voice', room: voice.room, op: 'mic'})}
    >
     <MotionIcon icon={voice.muted || voice.deaf ? MicOff : Mic} size={16} />
    </Button>
    <Button
     variant="secondary"
     size="sm"
     aria-pressed={voice.deaf}
     aria-label="Наушники"
     onClick={() => void action({type: 'voice', room: voice.room, op: 'deaf'})}
    >
     <MotionIcon icon={voice.deaf ? HeadphoneOff : Headphones} size={16} />
    </Button>
    {control && <RoomMusicControl key={`music-${interactive}`} music={control} joined compact />}
    <PresentationControl key={`presentation-${interactive}`} voice={presentation} desktop={desktop} compact />
    <Button
     variant="destructive"
     size="sm"
     aria-label="Выйти из комнаты"
     onClick={() => void action({type: 'voice', room: voice.room, op: 'leave'})}
    >
     <PhoneOff size={16} />
    </Button>
   </div>
  </section>
 );
}
