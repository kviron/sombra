export type StickerTransferMode = 'copy' | 'move';

export type StickerTransferRequest = {
 sourcePackId: string;
 targetPackId: string;
 mode: StickerTransferMode;
 stickers: string[];
};

export type StickerTransferResult = {count: number};
