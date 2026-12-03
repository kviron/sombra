import {api} from '@/shared/api';
import type {StickerAgentChats, StickerAgentState} from '@/shared/types';

export const stickerAgentService = {
 chats: (packId: string, action: 'list' | 'create' | 'clear' | 'delete', chatId?: string) =>
  api.stickerAgent.chats<StickerAgentChats>({packId, action, chatId}),
 state: (packId: string, chatId?: string) => api.stickerAgent.state<StickerAgentState | null>({packId, chatId}),
 start: (packId: string, chatId: string | undefined, prompt: string, requestId: string, references: string[]) =>
  api.stickerAgent.start<StickerAgentState>({packId, chatId, prompt, requestId, references}),
 confirm: (packId: string, chatId: string | undefined, draftId: string) =>
  api.stickerAgent.confirm<StickerAgentState>({packId, chatId, draftId}),
 cancel: (packId: string, chatId: string | undefined, draftId: string) =>
  api.stickerAgent.cancel<StickerAgentState>({packId, chatId, draftId}),
 seen: (packId: string, chatId: string | undefined, draftId: string) => api.stickerAgent.seen({packId, chatId, draftId})
};
