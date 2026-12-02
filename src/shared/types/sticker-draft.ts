export type StickerDraftTarget = {packId?: string; name?: string};

export type StickerDraft = {
 id: string;
 status: 'queued' | 'running' | 'ready' | 'applied' | 'failed';
 text?: string;
 images?: string[];
};
