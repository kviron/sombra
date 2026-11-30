import {createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Pause, Play, SkipBack, SkipForward, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import type {ChatMessage} from '@/shared/types';
import {isVoiceMessage} from '@/shared/lib/voice-message';
import {ConversationAudioContext, type ConversationAudioPlayback} from '../model/conversation-audio-context';
import {conversationAudioTracks, type ConversationAudioTrack} from '../model/conversation-audio-rules';
import {ConversationAudioEngine} from './conversation-audio-engine';

type Session = {id: string; channel: string; title: string; tracks: ConversationAudioTrack[]};
const emptyPlayback: ConversationAudioPlayback = {playing: false, position: 0, duration: 0, error: ''};

export function ConversationAudioProvider({
 messages,
 channel,
 title,
 userName,
 children
}: {
 messages: ChatMessage[];
 channel: string;
 title: string;
 userName: (id: string) => string;
 children: ReactNode;
}) {
 const tracks = useMemo(() => conversationAudioTracks(messages, channel), [messages, channel]);
 const [session, setSession] = useState<Session>();
 const [playback, setPlayback] = useState(emptyPlayback);
 const audio = useRef<HTMLAudioElement>(null);
 const sessionRef = useRef(session);
 sessionRef.current = session;
 const [playRequested, setPlayRequested] = useState(false);
 const current = session?.tracks.find(track => track.id === session.id);
 const index = session?.tracks.findIndex(track => track.id === session.id) ?? -1;

 const stop = () => {
  audio.current?.pause();
  setPlayRequested(false);
  setSession(undefined);
  setPlayback(emptyPlayback);
 };
 const select = (track: ConversationAudioTrack, queue = tracks, sourceTitle = title) => {
  audio.current?.pause();
  setPlayback(emptyPlayback);
  setSession({id: track.id, channel: track.message.channel, title: sourceTitle, tracks: queue});
  setPlayRequested(true);
 };
 const step = (direction: number) => {
  const active = sessionRef.current;
  if (!active) return;
  const next = active.tracks[active.tracks.findIndex(track => track.id === active.id) + direction];
  if (next) select(next, active.tracks, active.title);
  else setPlayRequested(false);
 };
 const toggle = () => {
  if (playRequested) {
   audio.current?.pause();
   setPlayRequested(false);
  } else {
   setPlayback(current => ({...current, error: ''}));
   setPlayRequested(true);
  }
 };

 useLayoutEffect(() => {
  setSession(active => {
   if (!active || active.channel !== channel) return active;
   return {...active, tracks};
  });
 }, [tracks, channel]);
 useEffect(() => {
  if (session && !current) stop();
 }, [session, current]);
 useEffect(() => {
  window.addEventListener('authchange', stop);
  window.addEventListener('attachmentcachechange', stop);
  return () => {
   window.removeEventListener('authchange', stop);
   window.removeEventListener('attachmentcachechange', stop);
  };
 }, []);

 return (
  <ConversationAudioContext.Provider
   value={{
    control: (messageId, attachmentId) => {
     const track = tracks.find(item => item.id === `${messageId}:${attachmentId}`);
     if (!track) return undefined;
     const active = current?.id === track.id;
     return {
      playing: active && playback.playing,
      currentTime: active ? playback.position : 0,
      duration: active ? playback.duration : undefined,
      onToggle: () => (active ? toggle() : select(track)),
      onSeek: time => {
       if (active && audio.current) audio.current.currentTime = time;
      }
     };
    }
   }}
  >
   {current && session && (
    <ConversationAudioEngine
     key={current.id}
     track={current}
     audio={audio}
     playRequested={playRequested}
     update={patch => setPlayback(previous => ({...previous, ...patch}))}
     onEnded={() => step(1)}
     onBlocked={() => setPlayRequested(false)}
    />
   )}
   <ConversationAudioBarContext.Provider
    value={
     current && session ? (
      <div
       className="border-border bg-card/80 flex shrink-0 items-center gap-1 border-b px-3 py-1.5 backdrop-blur-md"
       aria-label="Воспроизведение аудиозаписей"
      >
       <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Предыдущая аудиозапись"
        disabled={index <= 0}
        onClick={() => step(-1)}
       >
        <SkipBack />
       </Button>
       <Button
        variant="ghost"
        size="icon-sm"
        aria-label={playRequested ? 'Приостановить аудио' : 'Продолжить аудио'}
        onClick={toggle}
       >
        {playRequested ? <Pause /> : <Play />}
       </Button>
       <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Следующая аудиозапись"
        disabled={index >= session.tracks.length - 1}
        onClick={() => step(1)}
       >
        <SkipForward />
       </Button>
       <div className="min-w-0 flex-1 px-2 text-xs">
        <div className="truncate font-medium">
         {userName(current.message.user)} ·{' '}
         {isVoiceMessage(current.attachment.name) ? 'Голосовое сообщение' : current.attachment.name}
        </div>
        <div className="text-muted-foreground truncate">{playback.error || session.title}</div>
       </div>
       <span className="text-muted-foreground text-xs tabular-nums">
        {formatTime(playback.position)} / {formatTime(playback.duration)}
       </span>
       <Button variant="ghost" size="icon-sm" aria-label="Закрыть аудиоплеер" onClick={stop}>
        <X />
       </Button>
      </div>
     ) : null
    }
   >
    {children}
   </ConversationAudioBarContext.Provider>
  </ConversationAudioContext.Provider>
 );
}

const ConversationAudioBarContext = createContext<ReactNode>(null);
export function ConversationAudioBar() {
 return useContext(ConversationAudioBarContext);
}

function formatTime(seconds: number) {
 const whole = Math.max(0, Math.floor(seconds));
 return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
