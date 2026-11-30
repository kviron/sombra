import type {ChatMessage, MessageAttachmentMetadata} from '@/shared/types';
import {getMessageAttachments} from '../../../shared/lib/message-attachments.ts';
import {attachmentCategory} from './conversation-materials.ts';

export type ConversationAudioTrack = {
 id: string;
 message: ChatMessage;
 attachment: MessageAttachmentMetadata;
};

export function conversationAudioTracks(messages: ChatMessage[], channel: string): ConversationAudioTrack[] {
 return messages
  .filter(message => message.channel === channel)
  .slice()
  .sort((a, b) => a.time - b.time)
  .flatMap(message =>
   getMessageAttachments(message)
    .filter(file => attachmentCategory(file.name, file.mime) === 'audio' && (!file.expired || file.cached))
    .map(attachment => ({id: `${message.id}:${attachment.id}`, message, attachment}))
  );
}
