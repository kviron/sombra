import {api} from '@/shared/api';
import type {StickerAgentState} from '@/shared/types';

export const stickerAgentService = {
 state: (packId: string) => api.stickerAgent.state<StickerAgentState | null>({packId}),
 start: (packId: string, prompt: string, requestId: string, references: string[]) =>
  api.stickerAgent.start<StickerAgentState>({packId, prompt, requestId, references}),
 confirm: (packId: string, draftId: string) => api.stickerAgent.confirm<StickerAgentState>({packId, draftId}),
 seen: (packId: string, draftId: string) => api.stickerAgent.seen({packId, draftId})
};
