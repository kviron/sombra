import {create} from 'zustand';

export const stickerReferenceDragType = 'application/x-sombra-sticker-references';

export const useStickerReferenceSelection = create<{
 request?: {packId: string; ids: string[]};
}>(() => ({}));

export function queueStickerReferences(packId: string, ids: string[]) {
 useStickerReferenceSelection.setState({request: {packId, ids}});
}
