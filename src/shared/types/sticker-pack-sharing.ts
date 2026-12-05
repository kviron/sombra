export type StickerPackShareMode = 'gift' | 'give';

export type StickerPackShareRequest = {
 packId: string;
 recipient: string;
 mode: StickerPackShareMode;
};
