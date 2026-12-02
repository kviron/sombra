export type StickerAgentDraft = {
 name: string;
 keywords: string[];
 image: string;
 targetId?: string | null;
 targetName?: string | null;
};

type TraceStep = {name: string; status: 'running' | 'done' | 'error'};

export type StickerAgentTurn = {id: string; prompt: string; reply?: string; steps?: TraceStep[]};

export type StickerAgentSummary = {
 id: string;
 packId: string;
 name: string;
 status: StickerAgentState['status'];
 revision: number;
 seen: boolean;
};

export type StickerAgentNotificationTarget = {account: string; stickerPack: string};

export type StickerAgentState = StickerAgentTurn & {
 status: 'running' | 'review' | 'answer' | 'saved' | 'error';
 history: StickerAgentTurn[];
 steps: TraceStep[];
 drafts?: StickerAgentDraft[];
 results?: {name: string; error: string | null}[];
};
