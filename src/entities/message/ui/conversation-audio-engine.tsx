import {useEffect, useRef, type RefObject} from 'react';
import type {ConversationAudioTrack} from '../model/conversation-audio-rules';
import type {ConversationAudioPlayback} from '../model/conversation-audio-context';
import {useAttachmentAudio} from '../model/use-attachment-audio';

export function ConversationAudioEngine({
 track,
 audio,
 playRequested,
 update,
 onEnded,
 onBlocked
}: {
 track: ConversationAudioTrack;
 audio: RefObject<HTMLAudioElement | null>;
 playRequested: boolean;
 update: (patch: Partial<ConversationAudioPlayback>) => void;
 onEnded: () => void;
 onBlocked: () => void;
}) {
 const root = useRef<HTMLDivElement>(null);
 const {url, error} = useAttachmentAudio({
  messageId: track.message.id,
  attachment: track.attachment,
  root,
  active: true
 });
 const latest = useRef({update, onBlocked});
 latest.current = {update, onBlocked};
 useEffect(() => {
  if (error) {
   latest.current.update({playing: false, error});
   latest.current.onBlocked();
  }
 }, [error]);
 useEffect(() => {
  const element = audio.current;
  if (!element || !url) return;
  let live = true;
  if (playRequested) {
   void element.play().catch(() => {
    if (!live) return;
    latest.current.update({playing: false, error: 'Не удалось воспроизвести. Нажмите «Продолжить».'});
    latest.current.onBlocked();
   });
  } else element.pause();
  return () => {
   live = false;
   element.pause();
  };
 }, [url, playRequested, audio]);
 return (
  <audio
   ref={audio}
   src={url}
   preload="metadata"
   onPlay={() => update({playing: true})}
   onPause={() => update({playing: false})}
   onTimeUpdate={event => update({position: event.currentTarget.currentTime})}
   onLoadedMetadata={event =>
    update({duration: Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0})
   }
   onEnded={onEnded}
   onError={() => {
    update({playing: false, error: 'Не удалось воспроизвести аудио.'});
    onBlocked();
   }}
  />
 );
}
