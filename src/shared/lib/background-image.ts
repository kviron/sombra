import {readImageSource} from './image-crop';

const formats = ['image/png', 'image/jpeg', 'image/webp'];
export const backgroundFileAccept = formats.join(',');

export async function prepareBackgroundImage(file: File, maxEdge = 2560, maxBytes = Infinity) {
 if (!formats.includes(file.type)) throw new Error('Выберите PNG, JPEG или WebP.');
 const {info} = await readImageSource(file, 'cover');
 const bitmap = await createImageBitmap(file);
 try {
  if (bitmap.width !== info.width || bitmap.height !== info.height) throw new Error('Не удалось открыть изображение.');
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Не удалось обработать изображение.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.9, 0.75, 0.55]) {
   const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality));
   if (image?.type !== 'image/webp') throw new Error('Не удалось обработать изображение.');
   if (image.size <= maxBytes) return image;
  }
  throw new Error('Выберите изображение меньшего размера.');
 } finally {
  bitmap.close();
 }
}
