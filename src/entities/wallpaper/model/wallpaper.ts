import {useEffect, useState, useSyncExternalStore} from 'react';
import {tauri} from '@/shared/api';
import {
 appScope,
 assetLimit,
 cacheLimit,
 groupScope,
 parseSelection,
 sniff,
 type Asset,
 type Selection
} from './selection';
import {allowedSignInWallpaper, desktopAppWallpaperId, signInWallpaperOwner} from './sign-in-selection';

const prefix = 'sombra.wallpaper.v1.';
const change = 'sombra:wallpaper-change';
const staleAge = 86_400_000;
const sharedRetention = staleAge * 7;
const sharedPrefix = 'sombra.wallpaper.shared.v1.';
const signInOwnerKey = 'sombra.sign-in-wallpaper.owner.v1';
const signInHiddenKey = 'sombra.sign-in-wallpaper.hidden.v1.';
const records = 'assets';
type Cached = {blob: Blob; saved: number};
function readLocal(key: string) {
 try {
  return localStorage.getItem(key);
 } catch {
  return null;
 }
}
function rawFor(scope?: string) {
 return scope ? readLocal(prefix + scope) : null;
}
function listen(cb: () => void) {
 window.addEventListener(change, cb);
 window.addEventListener('storage', cb);
 return () => {
  window.removeEventListener(change, cb);
  window.removeEventListener('storage', cb);
 };
}
async function cache<T>(
 mode: IDBTransactionMode,
 action: (store: IDBObjectStore, result: (value: T) => void, tx: IDBTransaction) => void
) {
 const db = await new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('sombra-wallpaper-cache', 1);
  req.onupgradeneeded = () => req.result.createObjectStore(records);
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(new Error('Локальный кэш обоев недоступен.'));
 });
 try {
  return await new Promise<T>((resolve, reject) => {
   let value: T;
   const tx = db.transaction(records, mode);
   tx.oncomplete = () => resolve(value);
   tx.onabort = () =>
    reject(new Error('Не удалось обновить кэш обоев. Если он заполнен, удалите старый фон и повторите.'));
   action(
    tx.objectStore(records),
    v => {
     value = v;
    },
    tx
   );
  });
 } finally {
  db.close();
 }
}
function keep(source: Asset['source']) {
 const ids = new Set<string>();
 for (const key of Object.keys(localStorage)) {
  if (key.startsWith(sharedPrefix)) {
   const cached = sharedCacheEntry(key);
   if (cached && cached.seen >= Date.now() - sharedRetention && cached.asset.source === source)
    ids.add(cached.asset.id);
   continue;
  }
  if (!key.startsWith(prefix)) continue;
  const item = parseSelection(localStorage.getItem(key));
  if (item?.mode === 'custom' && item.asset.source === source) ids.add(item.asset.id);
 }
 return ids;
}
async function remove(asset: Asset) {
 if (asset.source === 'desktop') return tauri.commands.wallpapers.remove(asset.id);
 await cache<void>('readwrite', store => {
  store.delete(asset.id);
 });
}
export async function pruneWallpapers() {
 if (tauri.isTauri()) return tauri.commands.wallpapers.prune([...keep('desktop')]);
 const ids = keep('web');
 return cache<number>('readwrite', (store, result) => {
  let removed = 0;
  const req = store.openCursor();
  req.onsuccess = () => {
   const cursor = req.result;
   if (!cursor) return result(removed);
   if (!ids.has(String(cursor.key)) && (cursor.value as Cached).saved <= Date.now() - staleAge) {
    cursor.delete();
    removed++;
   }
   cursor.continue();
  };
 });
}
export async function setWallpaper(scope: string, value?: Selection, signInScope?: string) {
 const previous = parseSelection(rawFor(scope));
 try {
  if (value) localStorage.setItem(prefix + scope, JSON.stringify(value));
  else localStorage.removeItem(prefix + scope);
 } catch (error) {
  if (value?.mode === 'custom') await remove(value.asset).catch(() => {});
  throw error;
 }
 if (scope === appScope && tauri.isTauri()) {
  const assetId = desktopAppWallpaperId(rawFor(appScope));
  // Retain a marker after resetting so an old or reassigned wallpaper is never adopted again.
  try {
   localStorage.setItem(
    signInOwnerKey,
    signInScope && assetId ? JSON.stringify({scope: signInScope, assetId}) : 'null'
   );
  } catch {
   // A previous claim cannot authorize a different asset ID.
  }
 }
 window.dispatchEvent(new Event(change));
 if (previous?.mode === 'custom') {
  try {
   if (!keep(previous.asset.source).has(previous.asset.id)) await remove(previous.asset);
  } catch {
   /* Prune can clean later. */
  }
 }
}
async function saveBrowser(file: File): Promise<Asset> {
 if (!file.size || file.size > assetLimit) throw new Error('Выберите файл не больше 32 МиБ.');
 const mime = sniff(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
 if (!mime) throw new Error('Поддерживаются PNG, JPEG, WebP, MP4 и WebM.');
 const id = crypto.randomUUID().replaceAll('-', '');
 await cache<void>('readwrite', (store, _result, tx) => {
  let size = file.size;
  const req = store.openCursor();
  req.onsuccess = () => {
   const cursor = req.result;
   if (!cursor) {
    store.add({blob: file.slice(0, file.size, mime), saved: Date.now()} satisfies Cached, id);
    return;
   }
   size += (cursor.value as Cached).blob.size;
   if (size > cacheLimit) tx.abort();
   else cursor.continue();
  };
 });
 return {id, mime, source: 'web'};
}
export async function importWallpaper(scope: string, file?: File, workshop = false, signInScope?: string) {
 const asset = tauri.isTauri()
  ? await (workshop ? tauri.commands.wallpapers.importWorkshop() : tauri.commands.wallpapers.importFile())
  : file
    ? await saveBrowser(file)
    : undefined;
 if (asset) await setWallpaper(scope, {mode: 'custom', asset}, signInScope);
}
export async function readWallpaperAsset(asset: Asset) {
 if (asset.source === 'desktop') return new Blob([await tauri.commands.wallpapers.read(asset.id)], {type: asset.mime});
 const cached = await cache<Cached | undefined>('readonly', (store, result) => {
  const req = store.get(asset.id);
  req.onsuccess = () => result(req.result);
 });
 return cached?.blob;
}
const sharedLimit = 1024 * 1024;

function sharedCacheEntry(key: string) {
 try {
  const draft = JSON.parse(localStorage.getItem(key) ?? 'null');
  const selection = parseSelection(JSON.stringify(draft?.selection));
  if (typeof draft.hash === 'string' && selection?.mode === 'custom') {
   return {hash: draft.hash as string, asset: selection.asset, seen: Number(draft.seen) || 0};
  }
 } catch {
  // A stale/invalid cache mapping never prevents displaying or fetching the background.
 }
}

function persistShared(key: string, hash: string, asset: Asset) {
 localStorage.setItem(key, JSON.stringify({hash, seen: Date.now(), selection: {mode: 'custom', asset}}));
}

function sharedBytes(image: string) {
 const header = 'data:image/webp;base64,';
 if (!image.startsWith(header) || image.length > header.length + Math.ceil(sharedLimit / 3) * 4)
  throw new Error('Недопустимый формат общего фона.');
 const bytes = Uint8Array.from(atob(image.slice(header.length)), character => character.charCodeAt(0));
 if (bytes.length > sharedLimit || sniff(bytes) !== 'image/webp') throw new Error('Недопустимый формат общего фона.');
 return bytes;
}

export function useSharedWallpaper(
 scope: string | undefined,
 hash: string | undefined,
 loadImage: () => Promise<string>
) {
 const key = scope && hash ? sharedPrefix + scope : undefined;
 const [result, setResult] = useState<{key: string; hash: string; url: string}>();

 useEffect(() => {
  if (!key || !hash) return;
  let active = true;
  let url: string | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  async function readyImage(blob: Blob) {
   const candidate = URL.createObjectURL(blob);
   try {
    const image = new Image();
    image.src = candidate;
    await image.decode();
    return candidate;
   } catch (error) {
    URL.revokeObjectURL(candidate);
    throw error;
   }
  }
  async function resolve(storageKey: string, version: string) {
   const previous = sharedCacheEntry(storageKey);
   const cached = previous?.hash === version ? previous.asset : undefined;
   let decoded: string | undefined;
   try {
    if (cached) {
     try {
      const blob = await readWallpaperAsset(cached);
      if (!active) return;
      if (blob?.size) decoded = await readyImage(blob);
     } catch {
      // Retry from the authorized source if cached media is no longer readable.
     }
    }
    if (!active) return;
    if (!decoded) {
     const bytes = sharedBytes(await loadImage());
     if (!active) return;
     const blob = new Blob([bytes], {type: 'image/webp'});
     decoded = await readyImage(blob);
     if (!active) return;
     const asset = tauri.isTauri()
      ? await tauri.commands.wallpapers.cacheShared(await blob.arrayBuffer())
      : await saveBrowser(new File([blob], 'group.webp', {type: blob.type}));
     if (!active) {
      await remove(asset).catch(() => {});
      return;
     }
     try {
      persistShared(storageKey, version, asset);
     } catch (error) {
      await remove(asset).catch(() => {});
      throw error;
     }
     if (previous && previous.asset.id !== asset.id) void remove(previous.asset).catch(() => {});
    } else if (cached) {
     try {
      persistShared(storageKey, version, cached);
     } catch {
      /* Cached bytes remain usable. */
     }
    }
    if (!active) return;
    url = decoded;
    decoded = undefined;
    setResult({key: storageKey, hash: version, url});
   } finally {
    if (decoded) URL.revokeObjectURL(decoded);
   }
  }
  void resolve(key, hash).catch(() => {
   if (active)
    retry = setTimeout(() => {
     void resolve(key, hash).catch(() => {});
    }, 5000);
  });
  return () => {
   active = false;
   if (retry) clearTimeout(retry);
   if (url) URL.revokeObjectURL(url);
   setResult(current => (current?.key === key && current.hash === hash ? undefined : current));
  };
 }, [key, hash, loadImage]);

 return result && result.key === key && result.hash === hash ? result.url : undefined;
}

export function useSelection(scope?: string) {
 return parseSelection(
  useSyncExternalStore(
   listen,
   () => rawFor(scope),
   () => null
  )
 );
}
export function useWallpaper(scope?: string) {
 const raw = useSyncExternalStore(
  listen,
  () => rawFor(scope),
  () => null
 );
 return useResolvedWallpaper(raw);
}

function useResolvedWallpaper(raw: string | null) {
 const selection = parseSelection(raw);
 const [resolved, setResolved] = useState<{raw: string | null; url?: string}>({raw});
 // Invalidate before effect cleanup; a rapid A→B→A never exposes a revoked A URL.
 if (resolved.raw !== raw) setResolved({raw});
 useEffect(() => {
  const item = parseSelection(raw);
  if (item?.mode !== 'custom') return;
  let active = true;
  let url: string | undefined;
  void readWallpaperAsset(item.asset)
   .then(blob => {
    if (active && blob?.size) {
     url = URL.createObjectURL(blob);
     setResolved({raw, url});
    }
   })
   .catch(() => {});
  return () => {
   active = false;
   if (url) URL.revokeObjectURL(url);
  };
 }, [raw]);
 return {selection, url: resolved.raw === raw ? resolved.url : undefined};
}

const serverListeners = new Set<() => void>();
let desktopServer: string | undefined;
let serverLoading = false;
function onServer(cb: () => void) {
 serverListeners.add(cb);
 if (tauri.isTauri() && !desktopServer && !serverLoading) {
  serverLoading = true;
  void tauri.commands.wallpapers
   .namespace()
   .then(ns => {
    desktopServer = ns;
    serverListeners.forEach(fn => fn());
   })
   .catch(() => {})
   .finally(() => {
    serverLoading = false;
   });
 }
 return () => {
  serverListeners.delete(cb);
 };
}
const withoutServer = () => () => {};

function useWallpaperServer(needed = true) {
 return useSyncExternalStore(
  needed ? onServer : withoutServer,
  () => (needed ? (tauri.isTauri() ? desktopServer : window.location.origin) : undefined),
  () => undefined
 );
}

export function useGroupWallpaperScope(account?: string, group?: string) {
 const server = useWallpaperServer();
 return server && account && group ? groupScope(server, account, group) : undefined;
}

export function useDesktopWallpaperScope(account?: string) {
 const enabled = !!account && tauri.isTauri();
 const server = useWallpaperServer(enabled);
 return enabled && server ? JSON.stringify([server, account]) : undefined;
}

function readSignInSelection(scope?: string) {
 return scope
  ? allowedSignInWallpaper({
     scope,
     wallpaper: rawFor(appScope),
     owner: readLocal(signInOwnerKey),
     hidden: readLocal(signInHiddenKey + scope) === '1'
    })
  : null;
}

export function useSignInWallpaper(accountId: string) {
 const scope = useDesktopWallpaperScope(accountId);
 const raw = useSyncExternalStore(
  listen,
  () => readSignInSelection(scope),
  () => null
 );
 return useResolvedWallpaper(raw);
}

// Only called after a successful sign-in with one known local account, never on a guest route.
export function bindExistingSignInWallpaper(scope: string) {
 if (readLocal(signInOwnerKey) !== null) return;
 const assetId = desktopAppWallpaperId(rawFor(appScope));
 if (!assetId) return;
 try {
  localStorage.setItem(signInOwnerKey, JSON.stringify({scope, assetId}));
  window.dispatchEvent(new Event(change));
 } catch {
  // Without a persisted claim, pre-auth must keep the stock background.
 }
}

export function useSignInWallpaperSettings(scope?: string) {
 const wallpaper = useSyncExternalStore(
  listen,
  () => rawFor(appScope),
  () => null
 );
 const owner = useSyncExternalStore(
  listen,
  () => readLocal(signInOwnerKey),
  () => null
 );
 const approved = useSyncExternalStore(
  listen,
  () => readSignInSelection(scope),
  () => null
 );
 const assetId = desktopAppWallpaperId(wallpaper);
 const claim = signInWallpaperOwner(owner);
 // An unclaimed legacy selection can be pinned explicitly to the verified profile.
 const canEnable = !!(scope && assetId && (!claim || claim.scope === scope || claim.assetId !== assetId));

 function setEnabled(enabled: boolean) {
  if (!scope || !canEnable) return;
  if (enabled && assetId) {
   localStorage.setItem(signInOwnerKey, JSON.stringify({scope, assetId}));
   localStorage.removeItem(signInHiddenKey + scope);
  } else {
   localStorage.setItem(signInHiddenKey + scope, '1');
  }
  window.dispatchEvent(new Event(change));
 }

 return {enabled: !!approved, canEnable, setEnabled};
}

type GroupWallpaperContext = {
 scope?: string;
 account: string;
 group: string;
 sharedHash?: string;
};

let activeGroup: GroupWallpaperContext | undefined;
const groupListeners = new Set<() => void>();

export function enterGroupWallpaper(value?: GroupWallpaperContext) {
 activeGroup = value;
 groupListeners.forEach(fn => fn());
 return () => {
  if (activeGroup !== value) return;
  activeGroup = undefined;
  groupListeners.forEach(fn => fn());
 };
}

function subscribeActiveGroup(fn: () => void) {
 groupListeners.add(fn);
 return () => {
  groupListeners.delete(fn);
 };
}

export const useActiveGroupWallpaper = () =>
 useSyncExternalStore(
  subscribeActiveGroup,
  () => activeGroup,
  () => undefined
 );
