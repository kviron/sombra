import {strToU8, zipSync} from 'fflate';
import type {Sticker} from '@/shared/types';
import {requestStickerImage} from './sticker-image-cache';

async function readStickerFile(sticker: Sticker) {
 const image = sticker.image || (await requestStickerImage(sticker, 'original'));
 const match = /^data:image\/(png|webp);base64,(.+)$/.exec(image);
 if (!match) throw new Error(`Не удалось прочитать стикер «${sticker.name}».`);
 const extension = match[1];
 const bytes = Uint8Array.from(atob(match[2]), value => value.charCodeAt(0));
 return {extension, bytes};
}

function downloadFile(blob: Blob, name: string, extension: string, fallback: string) {
 const filename =
  name
   .replace(/[<>:"/\\|?*]/g, '_')
   .trim()
   .replace(/\.+$/, '') || fallback;
 const url = URL.createObjectURL(blob);
 const anchor = document.createElement('a');
 anchor.href = url;
 anchor.download = `${filename}.${extension}`;
 document.body.append(anchor);
 try {
  anchor.click();
 } finally {
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
 }
}

export async function downloadSticker(sticker: Sticker) {
 const {extension, bytes} = await readStickerFile(sticker);
 downloadFile(new Blob([bytes], {type: `image/${extension}`}), sticker.name, extension, 'Стикер');
}

export function downloadSelectedStickers(title: string, stickers: Sticker[]) {
 return stickers.length === 1
  ? downloadSticker(stickers[0])
  : downloadStickerPack(`${title} — выбранные стикеры`, stickers);
}

export async function stickerPackArchive(title: string, stickers: Sticker[]) {
 if (!stickers.length) throw new Error('В наборе нет стикеров.');
 const files: Record<string, Uint8Array> = {};
 const manifest = [];
 for (const [index, sticker] of stickers.entries()) {
  const {extension, bytes} = await readStickerFile(sticker);
  const file = `stickers/${String(index + 1).padStart(4, '0')}.${extension}`;
  files[file] = bytes;
  manifest.push({file, name: sticker.name, keywords: sticker.keywords ?? []});
 }
 files['manifest.json'] = strToU8(JSON.stringify({name: title, stickers: manifest}, null, 2));
 return zipSync(files, {level: 0});
}

export async function downloadStickerPack(title: string, stickers: Sticker[]) {
 const archive = await stickerPackArchive(title, stickers);
 downloadFile(new Blob([Uint8Array.from(archive)], {type: 'application/zip'}), title, 'zip', 'Стикеры');
}
