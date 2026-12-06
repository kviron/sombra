import {create} from 'zustand';
import type {StickerAgentDraft} from '@/shared/types';

import type {StickerPackEdit} from './sticker-library';

export type StickerDraftEdit = Extract<StickerPackEdit, {type: 'save'}> & {keepDraft?: boolean};
export type PackStickerDraft = StickerAgentDraft & {
 turnId: string;
 index: number;
 chatId?: string;
 generating?: true;
 locked?: boolean;
};
const empty: readonly PackStickerDraft[] = [];
const scope = (owner: string, pack: string) => JSON.stringify([owner, pack]);

const useDraftStore = create<{
 drafts: Record<string, readonly PackStickerDraft[]>;
 replace: (owner: string, pack: string, drafts: readonly PackStickerDraft[]) => void;
}>(set => ({
 drafts: {},
 replace: (owner, pack, drafts) =>
  set(state => ({
   drafts: {...state.drafts, [scope(owner, pack)]: drafts}
  }))
}));

export function usePackStickerDrafts(owner: string, pack?: string) {
 return useDraftStore(state => (pack ? state.drafts[scope(owner, pack)] : undefined) ?? empty);
}

export function setPackStickerDrafts(owner: string, pack: string, drafts: readonly PackStickerDraft[]) {
 useDraftStore.getState().replace(owner, pack, drafts);
}
