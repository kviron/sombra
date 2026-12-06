import {api} from '@/shared/api';
import type {StickerImageResponse} from '@/shared/types';
import type {StickerDraft, StickerDraftTarget} from '@/shared/types/sticker-draft';
import type {StickerPackShareRequest} from '@/shared/types/sticker-pack-sharing';
import type {StickerTransferRequest, StickerTransferResult} from '@/shared/types/sticker-transfer';

type OwnedPack = {pack: string; packId: string; bot?: string};
function ownedAction(
 action: string,
 payload: Record<string, unknown>,
 fallback: (payload: Record<string, unknown>) => Promise<unknown>
) {
 const {bot, ...data} = payload;
 return bot ? api.bot.updateStickers({bot, action, ...data}) : fallback(data);
}

/** Стикеры: картинки, публичные наборы и их установка. */
export const stickerService = {
 createDraft: (payload: StickerDraftTarget & {prompt: string; references: string[]; previous?: string}) =>
  api.sticker.createDraft<StickerDraft>(payload),
 getDraft: (id: string) => api.sticker.getDraft<StickerDraft>({id}),
 applyDraft: (id: string) => api.sticker.applyDraft<StickerDraft>({id}),
 image: (payload: {sticker: string}) => api.sticker.image<StickerImageResponse>(payload),
 thumbnail: (payload: {sticker: string}) => api.sticker.thumbnail<StickerImageResponse>(payload),
 listPublicPacks: <T = unknown>(payload: Record<string, unknown> = {}) => api.sticker.listPublicPacks<T>(payload),
 installPublicPack: (payload: Record<string, unknown>) => api.sticker.installPublicPack(payload),
 importPack: (payload: Record<string, unknown>) => ownedAction('import_sticker_pack', payload, api.sticker.importPack),
 renamePack: (payload: OwnedPack & {name: string}) =>
  ownedAction('rename_sticker_pack', payload, api.sticker.renamePack),
 saveItem: (payload: OwnedPack & {sticker?: string; name: string; keywords: string[]; image?: string}) =>
  ownedAction('save_sticker_item', payload, api.sticker.saveItem),
 removeItems: (payload: OwnedPack & {stickers: string[]}) =>
  ownedAction('remove_sticker_items', payload, api.sticker.removeItems),
 transferItems: (payload: StickerTransferRequest) => api.sticker.transferItems<StickerTransferResult>(payload),
 sharePack: (payload: StickerPackShareRequest) => api.sticker.sharePack(payload),
 removeInstalledPack: (payload: Record<string, unknown>) => api.sticker.removeInstalledPack(payload),
 setPackCover: (packId: string, sticker: string) => api.sticker.setPackCover({packId, sticker}),
 setPackPublic: (payload: Record<string, unknown>) => api.sticker.setPackPublic(payload),
 // Сервер удаляет либо один стикер, либо весь набор — различает поле `sticker`.
 remove: (payload: {group?: string; pack: string; sticker?: string; bot?: string}) =>
  payload.sticker
   ? ownedAction(
      'remove_sticker',
      payload.bot ? {bot: payload.bot, sticker: payload.sticker} : payload,
      api.sticker.removeSticker
     )
   : ownedAction('remove_sticker_pack', payload, api.sticker.removePack)
};
