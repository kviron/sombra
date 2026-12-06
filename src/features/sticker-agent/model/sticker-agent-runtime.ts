import type {AttachmentAdapter, ThreadMessageLike} from '@assistant-ui/react';
import {prepareReference, stickerReferenceTypes} from '@/entities/sticker';
import type {StickerAgentState, StickerAgentTurn} from '@/shared/types';
import {stickerRunStatus, type StickerRunStatus} from './sticker-run-activity';

export const stickerAttachmentType = 'sombra-sticker';
export const stickerAttachmentMime = 'application/x-sombra-sticker';
export const stickerReferenceLimit = 8;
export const stickerObjectLimit = 20;
export const stickerReferenceLimitMessage = 'Можно приложить до восьми изображений.';
export const stickerObjectLimitMessage = 'Можно приложить до 20 стикеров из набора.';

export type StickerAssistantData = Pick<StickerAgentState, 'steps' | 'results' | 'status' | 'seriesProgress'> & {
 error?: string;
 activityStatus?: StickerRunStatus;
};

export function stickerThreadMessages(thread: StickerAgentState | null | undefined): ThreadMessageLike[] {
 if (!thread) return [];
 const messages: ThreadMessageLike[] = [];
 function append(turn: StickerAgentTurn, active?: StickerAgentState) {
  messages.push({
   id: 'user-' + turn.id,
   role: 'user',
   content: turn.prompt,
   attachments: [
    ...(turn.references ?? []).map((image, index) => ({
     id: `${turn.id}-reference-${index}`,
     name: `Референс ${index + 1}`,
     type: 'image',
     status: {type: 'complete' as const},
     content: [{type: 'image' as const, image}]
    })),
    ...(turn.stickerReferences ?? []).map(sticker => ({
     id: sticker.id,
     name: sticker.name,
     type: stickerAttachmentType,
     status: {type: 'complete' as const},
     content: []
    }))
   ]
  });
  const steps = turn.steps ?? [];
  if (turn.reply || steps.length || active) {
   const custom: StickerAssistantData = {
    steps,
    seriesProgress: active?.seriesProgress,
    activityStatus: stickerRunStatus(active, !!turn.generationError),
    error:
     active?.status === 'error' ||
     turn.generationError ||
     (steps.some(step => step.name === 'Генерация изображения' && step.status === 'error') &&
      turn.reply?.startsWith('Не удалось создать черновик'))
      ? turn.reply
      : undefined,
    status: active?.status ?? 'answer',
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
 if (thread.id) append(thread, thread);
 return messages;
}

export function stickerAttachmentAdapter(count: () => number, setError: (message: string) => void): AttachmentAdapter {
 let pending = 0;
 return {
  accept: [...stickerReferenceTypes, stickerAttachmentMime].join(','),
  async add({file}) {
   if (count() + pending >= stickerReferenceLimit) {
    const message = stickerReferenceLimitMessage;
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
