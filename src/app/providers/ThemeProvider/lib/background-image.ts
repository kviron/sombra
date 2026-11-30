import {readImageSource} from '@/shared/lib/image-crop';

const imageKey = 'app-background';
const formats = ['image/png', 'image/jpeg', 'image/webp'];
export const backgroundFileAccept = formats.join(',');

export async function prepareBackgroundImage(file: File) {
 if (!formats.includes(file.type)) throw new Error('Выберите PNG, JPEG или WebP.');
 const {info} = await readImageSource(file, 'cover');
 const bitmap = await createImageBitmap(file);
 try {
  if (bitmap.width !== info.width || bitmap.height !== info.height) throw new Error('Не удалось открыть изображение.');
  const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Не удалось обработать изображение.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!image) throw new Error('Не удалось обработать изображение.');
  return image;
 } finally {
  bitmap.close();
 }
}

async function backgroundAsset<T>(mode: IDBTransactionMode, access: (store: IDBObjectStore) => IDBRequest<T>) {
 const db = await new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('sombra-appearance-assets', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('images');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(new Error('Локальное хранилище фона недоступно.'));
 });
 try {
  return await new Promise<T>((resolve, reject) => {
   const transaction = db.transaction('images', mode);
   const request = access(transaction.objectStore('images'));
   transaction.oncomplete = () => resolve(request.result);
   transaction.onabort = () => reject(new Error('Не удалось обновить фон в локальном хранилище.'));
  });
 } finally {
  db.close();
 }
}

export async function loadBackgroundImage(): Promise<Blob | undefined> {
 const image: unknown = await backgroundAsset('readonly', store => store.get(imageKey));
 return image instanceof Blob && image.size ? image : undefined;
}

export function saveBackgroundImage(image: Blob) {
 return backgroundAsset('readwrite', store => store.put(image, imageKey));
}

export function deleteBackgroundImage() {
 return backgroundAsset('readwrite', store => store.delete(imageKey));
}
