import type {StickerAgentDraftEdit} from '@/shared/types/sticker-agent';
import {api} from '@/shared/api';
import type {StickerAgentChats, StickerAgentState} from '@/shared/types';

export const stickerAgentService = {
 chats: (packId: string, action: 'list' | 'clear', chatId?: string) =>
  api.stickerAgent.chats<StickerAgentChats>({packId, action, chatId}),
 state: (packId: string, chatId?: string) => api.stickerAgent.state<StickerAgentState | null>({packId, chatId}),
 start: (
  packId: string,
  chatId: string | undefined,
  prompt: string,
  requestId: string,
  references: string[],
  stickerIds: string[],
  packName?: string
 ) => api.stickerAgent.start<StickerAgentState>({packId, chatId, prompt, requestId, references, stickerIds, packName}),
 approve: (packId: string, chatId: string | undefined, approveDraftId: string, requestId: string) =>
  api.stickerAgent.approve<StickerAgentState>({packId, chatId, approveDraftId, requestId}),
 confirm: (
  packId: string,
  chatId: string | undefined,
  draftId: string,
  stickerIndex: number,
  edit?: StickerAgentDraftEdit
 ) => api.stickerAgent.confirm<StickerAgentState | null>({packId, chatId, draftId, stickerIndex, edit}),
 edit: (
  packId: string,
  chatId: string | undefined,
  draftId: string,
  stickerIndex: number,
  edit: StickerAgentDraftEdit
 ) => api.stickerAgent.edit<StickerAgentState | null>({packId, chatId, draftId, stickerIndex, edit}),
 discard: (packId: string, chatId: string | undefined, draftId: string, stickerIndex: number) =>
  api.stickerAgent.discard<StickerAgentState | null>({packId, chatId, draftId, stickerIndex}),
 cancel: (packId: string, chatId: string | undefined, draftId: string) =>
  api.stickerAgent.cancel<StickerAgentState>({packId, chatId, draftId}),
 seen: (packId: string, chatId: string | undefined, draftId: string) => api.stickerAgent.seen({packId, chatId, draftId})
};
