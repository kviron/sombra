import {useMemo, useState} from 'react';
import {Headphones, HeadphoneOff, Mic, MicOff, PhoneOff} from 'lucide-react';
import {
 PresentationControl,
 RoomMusicControl,
 VoiceParticipants,
 selectVoiceChannelMembers,
 trackTime,
 type PresentationControls,
 type PresentationDesktop,
 type RoomMusicControls
} from '@/features/voice-room';
import {Button} from '@/shared/ui/button';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {UserAvatar} from '@/shared/ui/user-avatar';
import type {ChatState} from '@/shared/types';
import type {OverlayMusic, OverlayVoice} from '@/shared/types/game-overlay';
import type {DesktopPresentationSource} from '@/shared/types/presentation';
import type {OverlayRequest} from '../../model/use-game-overlay-window';

type VoiceActionProps = {
 voice: OverlayVoice;
 request: OverlayRequest;
 onError: (message: string) => void;
};

export function OverlayVoiceList({
 voice,
 state,
 title,
 interactive,
 request,
 onError
}: VoiceActionProps & {
 state: ChatState;
 title: string;
 interactive: boolean;
}) {
 const presence = state.voicePresence?.[voice.room];
 if (!interactive) {
  const participants = selectVoiceChannelMembers(voice, voice.room, state.me.id, presence);
  return (
   <ul className="game-overlay-voice game-overlay-roster" aria-label={`Участники — ${title}`}>
    {participants.map(({id, self}) => {
     const user = (self ? state.me : state.users.find(user => user.id === id)) ?? {id, name: 'Участник'};
     return (
      <li key={id}>
       <UserAvatar user={user} size="sm" presence={false} decorative />
       <span>{user.name || 'Участник'}</span>
      </li>
     );
    })}
   </ul>
  );
 }

 function run(intent: Parameters<OverlayRequest>[0]) {
  void request(intent).catch(reason => onError(String(reason)));
 }

 return (
  <div className="game-overlay-voice">
   <VoiceParticipants
    voice={{
     ...voice,
     leave: () => run({type: 'voice', room: voice.room, op: 'leave'}),
     setMicVolume: volume => run({type: 'volume', room: voice.room, user: state.me.id, volume})
    }}
    room={voice.room}
    title={title}
    me={state.me}
    users={state.users}
    presence={presence}
    volumeForUser={user => voice.participantVolumes[user] ?? 100}
    setUserVolume={(user, volume) => run({type: 'volume', room: voice.room, user, volume})}
   />
  </div>
 );
}

export function OverlayVoiceControls({
 voice,
 music,
 interactive,
 request,
 onError
}: VoiceActionProps & {music?: OverlayMusic; interactive: boolean}) {
 const [link, setLink] = useState('');
 const [limit, setLimit] = useState('1');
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
 if (!interactive) return null;

 function action(intent: Parameters<OverlayRequest>[0]) {
  return request(intent)
   .then(() => {})
   .catch(reason => onError(String(reason)));
 }
 const presentation: PresentationControls = {
  ...voice,
  presentationAudioSupported: voice.presentationAudioSupported ?? false,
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
  <>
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
   {control && <RoomMusicControl music={control} joined compact />}
   <PresentationControl voice={presentation} desktop={desktop} compact />
   <Button
    variant="destructive"
    size="sm"
    aria-label="Выйти из комнаты"
    onClick={() => void action({type: 'voice', room: voice.room, op: 'leave'})}
   >
    <PhoneOff size={16} />
   </Button>
  </>
 );
}
