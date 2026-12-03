export {backgroundFileAccept, prepareBackgroundImage} from '@/shared/lib/background-image';

const imageKey = 'app-background';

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
