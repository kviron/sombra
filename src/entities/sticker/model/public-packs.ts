// Публичные наборы стикеров: форма ответа сервера и запрос каталога.
import type {Sticker} from '@/shared/types';
import {stickerService} from './services/sticker-service';

export type PublicPack = {
 id: string;
 name: string;
 owner: string;
 count: number;
 installed: boolean;
 gifted?: boolean;
 cover?: Sticker | null;
 stickers: Sticker[];
};

export function setPublicPackInstalled(id: string, installed: boolean) {
 const change = installed ? stickerService.installPublicPack : stickerService.removeInstalledPack;
 return change({packId: id});
}

export const listPublicPacks = (options: {packId?: string; offset?: number} = {}) =>
 stickerService.listPublicPacks<{packs: PublicPack[]; nextOffset: number | null}>(options);
