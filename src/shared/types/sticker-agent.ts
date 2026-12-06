export type StickerAgentDraftEdit = {name: string; keywords: string[]; image?: string};

export type StickerAgentDraft = {
 name: string;
 keywords: string[];
 image: string;
 targetId?: string | null;
 targetName?: string | null;
};

type TraceStep = {name: string; status: 'running' | 'done' | 'error'};

export type StickerAgentStickerReference = {id: string; packId: string; name: string; keywords: string[]};

export type StickerAgentTurn = {
 id: string;
 prompt: string;
 reply?: string;
 steps?: TraceStep[];
 references?: string[];
 stickerReferences?: StickerAgentStickerReference[];
 generationError?: 'safety' | 'temporary' | 'unknown';
};

export type StickerAgentChat = {id: string; title: string};

export type StickerAgentChats = {chats: StickerAgentChat[]; chatId?: string};

export type StickerAgentSummary = {
 id: string;
 packId: string;
 chatId?: string;
 name: string;
 status: StickerAgentState['status'];
 revision: number;
 seen: boolean;
};

export type StickerAgentNotificationTarget = {account: string; stickerPack: string};

type StickerAgentDraftTurn = {
 id: string;
 chatId?: string;
 status: StickerAgentState['status'];
 drafts?: (StickerAgentDraft | null)[];
 savedDrafts?: number[];
};

export type StickerAgentState = StickerAgentTurn & {
 chatId?: string;
 status: 'running' | 'review' | 'answer' | 'saved' | 'error' | 'cancelled';
 history: StickerAgentTurn[];
 steps: TraceStep[];
 drafts?: (StickerAgentDraft | null)[];
 savedDrafts?: number[];
 draftQueue?: StickerAgentDraftTurn[];
 proposedPrompt?: string;
 results?: {name: string; error: string | null}[];
};
