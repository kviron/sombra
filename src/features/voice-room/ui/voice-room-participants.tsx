import {useRemoteControl} from './remote-control';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {useEffect, useEffectEvent, useRef, useState, type ReactNode} from 'react';
import {Maximize2, Minimize2, Users} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {UserContextMenu} from '@/entities/user';
import {useUserActions} from '@/shared/lib/user-actions';
import type {User, VoicePresence} from '@/shared/types';
import {selectRoomParticipants} from '../model/voice-selectors';
import {useMediaPlayback} from '../model/use-media-playback';
import type {Voice} from '../model/use-voice';

function hasVisibleVideo(stream?: MediaStream): boolean {
 return !!stream?.getVideoTracks().some(track => track.readyState === 'live' && track.enabled && !track.muted);
}

function VoiceTileVideo({
 stream,
 contain,
 onFirstFrame
}: {
 stream: MediaStream;
 contain: boolean;
 onFirstFrame?: () => Promise<void>;
}) {
 const playback = useMediaPlayback({stream, volume: 0, audioOnly: false});
 const video = useRef<HTMLVideoElement>(null);
 const confirmFrame = useEffectEvent(() => onFirstFrame?.());

 useEffect(() => {
  const element = video.current;
  if (!element) return;
  let active = true;
  let retry: ReturnType<typeof setTimeout> | undefined;
  function confirm() {
   void confirmFrame()?.catch(() => {
    if (active) retry = setTimeout(confirm, 1000);
   });
  }
  function hide() {
   if (element) delete element.dataset.receiving;
  }
  function show() {
   if (element && hasVisibleVideo(stream) && !element.dataset.receiving) {
    element.dataset.receiving = 'true';
    confirm();
   }
  }
  hide();
  const frame = element.requestVideoFrameCallback?.(show);
  if (frame === undefined) {
   if (element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) show();
   element.addEventListener('loadeddata', show);
  }
  element.addEventListener('emptied', hide);
  element.addEventListener('error', hide);
  return () => {
   active = false;
   clearTimeout(retry);
   if (frame !== undefined) element.cancelVideoFrameCallback(frame);
   element.removeEventListener('loadeddata', show);
   element.removeEventListener('emptied', hide);
   element.removeEventListener('error', hide);
  };
 }, [stream]);

 return (
  <video
   ref={element => {
    video.current = element;
    playback.attach(element);
   }}
   className={`pointer-events-none absolute inset-0 h-full w-full opacity-0 data-[receiving=true]:opacity-100 ${contain ? 'object-contain' : 'object-cover'}`}
   autoPlay
   playsInline
   muted
   onError={playback.onError}
  />
 );
}

function useVisibleVideo(stream?: MediaStream) {
 const [, refresh] = useState(0);
 useEffect(() => {
  if (!stream) return;
  let watched: MediaStreamTrack[] = [];
  const changed = () => refresh(value => value + 1);
  const sync = () => {
   for (const track of watched)
    for (const event of ['mute', 'unmute', 'ended']) track.removeEventListener(event, changed);
   watched = stream.getVideoTracks();
   for (const track of watched) for (const event of ['mute', 'unmute', 'ended']) track.addEventListener(event, changed);
   changed();
  };
  stream.addEventListener('addtrack', sync);
  stream.addEventListener('removetrack', sync);
  sync();
  return () => {
   stream.removeEventListener('addtrack', sync);
   stream.removeEventListener('removetrack', sync);
   for (const track of watched)
    for (const event of ['mute', 'unmute', 'ended']) track.removeEventListener(event, changed);
  };
 }, [stream]);
 return hasVisibleVideo(stream);
}

function VoicePeerVisual({
 stream,
 user,
 onOpen,
 onFocus,
 onFirstFrame,
 compact,
 selected
}: {
 stream?: MediaStream;
 user: User;
 onOpen: () => void;
 onFocus: () => void;
 onFirstFrame?: () => Promise<void>;
 compact: boolean;
 selected: boolean;
}) {
 const videoVisible = useVisibleVideo(stream);
 return (
  <>
   <TooltipLabel content={`Профиль ${user.name}`}>
    <button
     type="button"
     className="voice-tile-avatar"
     aria-label={`Профиль ${user.name}`}
     tabIndex={videoVisible && !selected ? -1 : undefined}
     onClick={onOpen}
    >
     <UserAvatar user={user} size={compact ? 'md' : 'xl'} decoration={user.decorations?.avatar} />
    </button>
   </TooltipLabel>
   {stream && videoVisible && !selected && (
    <>
     <VoiceTileVideo stream={stream} contain onFirstFrame={onFirstFrame} />
     <TooltipLabel content={`Развернуть видео · ${user.name}`}>
      <Button
       type="button"
       variant="ghost"
       className="group/tile absolute inset-0 h-full w-full items-start justify-end rounded-none bg-transparent p-2 hover:bg-transparent dark:hover:bg-transparent"
       aria-label={`Развернуть видео · ${user.name}`}
       onClick={onFocus}
      >
       <span className="rounded-md bg-black/70 p-1.5 text-white opacity-0 group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100">
        <Maximize2 aria-hidden="true" />
       </span>
      </Button>
     </TooltipLabel>
    </>
   )}
  </>
 );
}

type Props = {
 voice: Voice;
 room: string;
 presence?: VoicePresence[];
 users?: User[];
 meUser?: User;
 me: string;
 userName: (id: string) => string;
 intro: ReactNode;
 children: ReactNode;
};

export function VoiceRoomParticipants({voice, room, presence, users, meUser, me, userName, intro, children}: Props) {
 const actions = useUserActions();
 const [selected, setSelected] = useState<string>();
 const [hideParticipants, setHideParticipants] = useState(false);
 const joined = voice.room === room;
 const participants = selectRoomParticipants(voice, room, meUser?.id ?? '', presence);
 const selectedParticipant = joined ? participants.find(participant => participant.key === selected) : undefined;
 const selectedStream = selectedParticipant?.self
  ? (voice.local ?? undefined)
  : selectedParticipant && voice.streams[selectedParticipant.key];
 const hasSelectedVideo = useVisibleVideo(selectedStream);
 const focused = hasSelectedVideo && !!selectedStream && !!selectedParticipant;
 const remote = useRemoteControl(
  voice,
  room,
  focused ? selected : undefined,
  voice.remote ? userName(voice.remote.user) : ''
 );
 const assistant = voice.assistant;
 const assistantClient = voice.peers.find(peer => peer.kind === 'assistant')?.client;
 const confirmAssistantFrame = assistant?.awaitingVideo
  ? () => voice.controlAssistant({type: 'video-ready'}, assistant.generation)
  : undefined;

 if (selected && !focused) {
  setSelected(undefined);
  setHideParticipants(false);
 }

 const tiles = participants.map(participant => {
  const {self, key, id} = participant;
  const identity: User = (self ? meUser : users?.find(user => user.id === id)) ?? {
   id,
   name: self ? me : userName(id),
   bio: '',
   created_at: 0,
   online: true
  };
  const stream = joined ? (self ? (voice.local ?? undefined) : voice.streams[key]) : undefined;
  const status = self
   ? voice.presenting
     ? 'Вы · Демонстрация'
     : voice.muted || voice.deaf
       ? 'Вы · микрофон выключен'
       : 'Вы'
   : !joined
     ? 'В комнате'
     : voice.connections[key] === 'connected'
       ? 'На связи'
       : voice.connections[key] === 'failed'
         ? 'Переподключаюсь…'
         : 'Подключение…';
  const tile = (
   <div
    key={key}
    className={`voice-tile glass-panel border-glass-line relative flex items-center justify-center overflow-hidden rounded-xl border ${focused ? 'h-20 w-32 shrink-0' : 'min-h-[clamp(84px,40cqh,280px)]'}`}
   >
    <VoicePeerVisual
     stream={stream}
     user={identity}
     compact={focused}
     selected={focused && key === selected}
     onFirstFrame={key === assistantClient ? confirmAssistantFrame : undefined}
     onOpen={() => {
      if (identity.id) actions?.openProfile(identity.id);
     }}
     onFocus={() => setSelected(key)}
    />
    <span className="glass-raised glass-readable pointer-events-none absolute right-auto bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded px-2 py-1 text-xs">
     {identity.name}
     {!focused && ` · ${status}`}
    </span>
   </div>
  );
  return identity.id ? (
   <UserContextMenu key={key} user={identity}>
    {tile}
   </UserContextMenu>
  ) : (
   tile
  );
 });

 if (focused) {
  const name = selectedParticipant.self
   ? me
   : (users?.find(user => user.id === selectedParticipant.id)?.name ?? userName(selectedParticipant.id));
  const participantsLabel = hideParticipants ? 'Показать участников' : 'Скрыть участников';
  return (
   <section
    className="relative flex min-h-0 flex-1 flex-col gap-2 p-2"
    data-voice-video-focused
    aria-label={`Видео · ${name}`}
   >
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-black/70">
     <VoiceTileVideo
      key={selectedParticipant.key}
      stream={selectedStream}
      contain
      onFirstFrame={selectedParticipant.key === assistantClient ? confirmAssistantFrame : undefined}
     />
     {remote.pad}
     <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-2">
      <span className="truncate rounded-md bg-black/70 px-2 py-1 text-xs text-white">{name}</span>
      <div className="flex shrink-0 gap-1">
       <TooltipLabel content={participantsLabel}>
        <Button
         type="button"
         variant="secondary"
         size="icon-sm"
         aria-expanded={!hideParticipants}
         aria-label={participantsLabel}
         onClick={() => setHideParticipants(hidden => !hidden)}
        >
         <Users />
        </Button>
       </TooltipLabel>
       <TooltipLabel content="Вернуться к сетке">
        <Button
         type="button"
         variant="secondary"
         size="icon-sm"
         aria-label="Вернуться к сетке"
         onClick={() => {
          setSelected(undefined);
          setHideParticipants(false);
         }}
        >
         <Minimize2 />
        </Button>
       </TooltipLabel>
      </div>
     </div>
    </div>
    {remote.bar}
    {!hideParticipants && (
     <div className="flex shrink-0 justify-center-safe gap-2 overflow-x-auto" role="group" aria-label="Участники">
      {tiles}
     </div>
    )}
    {children}
   </section>
  );
 }

 return (
  <div className="min-h-0 flex-1 overflow-auto">
   <div className="voice-stage min-h-full gap-2 p-2 text-center">
    {intro}
    {remote.bar}
    {tiles.length > 0 && (
     <div className="voice-grid grid w-full max-w-[800px] grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-3.5 overflow-auto">
      {tiles}
     </div>
    )}
    {children}
   </div>
  </div>
 );
}
