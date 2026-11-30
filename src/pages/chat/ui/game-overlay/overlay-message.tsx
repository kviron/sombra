import {useCallback, useEffect, useState} from 'react';
import {MessageItem} from '../message-item';
import type {AttachmentFile, ChatMessage, ChatState, MessageAttachmentMetadata} from '@/shared/types';
import type {OverlayRequest} from '../../model/use-game-overlay-window';
import type {GifItem} from '@/shared/types/gifs';

function OverlayImage({
 message,
 attachment,
 request
}: {
 message: ChatMessage;
 attachment: MessageAttachmentMetadata;
 request: OverlayRequest;
}) {
 const [url, setUrl] = useState('');
 const [failed, setFailed] = useState(false);
 const {id, channel} = message;
 const attachmentId = attachment.id;
 const isPhoto = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(attachment.mime);

 useEffect(() => {
  if (!isPhoto || attachment.expired) return;
  let active = true;
  let objectUrl: string | undefined;
  void request({type: 'attachment', channel, message: id, attachmentId})
   .then(result => {
    if (!active) return;
    const file = result as AttachmentFile;
    if (!file?.data || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mime)) {
     setFailed(true);
     return;
    }
    objectUrl = URL.createObjectURL(
     new Blob([Uint8Array.from(atob(file.data), value => value.charCodeAt(0))], {type: file.mime})
    );
    setUrl(objectUrl);
   })
   .catch(() => {
    if (active) setFailed(true);
   });
  return () => {
   active = false;
   if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
 }, [id, channel, attachmentId, attachment.expired, isPhoto, request]);

 if (url) return <img className="game-overlay-image" src={url} alt={attachment.name} />;
 return (
  <span className="block text-xs">
   {attachment.name}
   {failed || attachment.expired ? ' · недоступно' : ''}
  </span>
 );
}

const noRefresh = async () => {};
const noError = () => {};

export function OverlayMessage({
 message,
 previous,
 state,
 request
}: {
 message: ChatMessage;
 previous?: ChatMessage;
 state: ChatState;
 request: OverlayRequest;
}) {
 const resolveGif = useCallback(
  async (link: string) => (await request({type: 'gif-resolve', channel: message.channel, link})) as GifItem | null,
  [message.channel, request]
 );
 return (
  <MessageItem
   message={message}
   previous={previous}
   readOnly
   state={{...state, canDeleteAny: false, voiceChannels: []}}
   refresh={noRefresh}
   onError={noError}
   userName={id => state.users.find(user => user.id === id)?.name || 'Участник'}
   resolveGif={resolveGif}
   openGif={async link => {
    await request({type: 'gif-open', channel: message.channel, link});
   }}
   renderAttachment={attachment => (
    <OverlayImage key={attachment.id} message={message} attachment={attachment} request={request} />
   )}
  />
 );
}
