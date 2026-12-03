import type {AttachmentAdapter, ThreadMessageLike} from '@assistant-ui/react';
import {prepareReference, stickerReferenceTypes} from '@/entities/sticker';
import type {StickerAgentState, StickerAgentTurn} from '@/shared/types';

export type StickerAssistantData = Pick<StickerAgentState, 'steps' | 'drafts' | 'results' | 'status'>;

export function stickerThreadMessages(thread: StickerAgentState | null | undefined): ThreadMessageLike[] {
 if (!thread) return [];
 const messages: ThreadMessageLike[] = [];
 function append(turn: StickerAgentTurn, active?: StickerAgentState) {
  messages.push({
   id: 'user-' + turn.id,
   role: 'user',
   content: turn.prompt,
   attachments: turn.references?.map((image, index) => ({
    id: `${turn.id}-reference-${index}`,
    name: `Референс ${index + 1}`,
    type: 'image',
    status: {type: 'complete'},
    content: [{type: 'image', image}]
   }))
  });
  const steps = turn.steps ?? [];
  if (turn.reply || steps.length || active) {
   const custom: StickerAssistantData = {
    steps,
    status: active?.status ?? 'answer',
    drafts: active?.drafts,
    results: active?.results
   };
   messages.push({
    id: 'assistant-' + turn.id,
    role: 'assistant',
    content: turn.reply ?? '',
    status: active?.status === 'running' ? {type: 'running'} : {type: 'complete', reason: 'stop'},
    metadata: {custom}
   });
  }
 }
 for (const turn of thread.history) append(turn);
 append(thread, thread);
 return messages;
}

export function stickerAttachmentAdapter(count: () => number, setError: (message: string) => void): AttachmentAdapter {
 let pending = 0;
 return {
  accept: stickerReferenceTypes.join(','),
  async add({file}) {
   if (count() + pending >= 3) {
    const message = 'Можно приложить до трёх референсов.';
    setError(message);
    throw new Error(message);
   }
   pending += 1;
   setError('');
   try {
    const image = await prepareReference(file);
    return {
     id: crypto.randomUUID(),
     type: 'image',
     name: file.name,
     contentType: 'image/webp',
     file,
     content: [{type: 'image', image}],
     status: {type: 'requires-action', reason: 'composer-send'}
    };
   } catch (error) {
    setError(error instanceof Error ? error.message : String(error));
    throw error;
   } finally {
    pending -= 1;
   }
  },
  async send(attachment) {
   return {...attachment, status: {type: 'complete'}, content: attachment.content ?? []};
  },
  async remove() {}
 };
}
