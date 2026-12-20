import {acquireWallpaperSource, type MediaLease} from './wallpaper-media';
import {beginWallpaperStage, stagedWallpaper} from './wallpaper-staged';
import {useEffect, useMemo, useState, useSyncExternalStore} from 'react';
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
import {allowedSignInWallpaper, desktopAppWallpaperId} from './sign-in-selection';

const prefix = 'sombra.wallpaper.v1.';
const change = 'sombra:wallpaper-change';
const staleAge = 86_400_000;
const sharedRetention = staleAge * 7;
const sharedPrefix = 'sombra.wallpaper.shared.v1.';
const signInOwnerKey = 'sombra.sign-in-wallpaper.owner.v1';
const records = 'assets';
type Cached = {blob: Blob; saved: number};
const retiringLayers = new Map<string, {selection: string}>();
const selectionIntents = new Map<string, symbol>();
const pendingSelections = new Map<string, symbol>();
const manualChoices = new Map<string, number>();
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
export function stageWallpaperApply(scope: string, value: Selection, signal: AbortSignal) {
 return beginWallpaperStage(scope, value, signal, () => window.dispatchEvent(new Event(change)));
}

export function currentWallpaperSelection(scope: string) {
 return rawFor(scope);
}

/** Register a choice before asynchronous import or renderer startup can resolve. */
export function beginWallpaperSelection(scope: string) {
 const intent = Symbol();
 selectionIntents.set(scope, intent);
 pendingSelections.set(scope, intent);
 manualChoices.set(scope, performance.now());
 stagedWallpaper(scope)?.fail();
 return intent;
}

export function currentWallpaperIntent(scope: string) {
 return selectionIntents.get(scope);
}

export function finishWallpaperSelection(scope: string, intent: symbol) {
 if (pendingSelections.get(scope) === intent) pendingSelections.delete(scope);
}

export function lastManualWallpaperChoice(scope: string) {
 return manualChoices.get(scope) ?? Number.NEGATIVE_INFINITY;
}

export function hasPendingWallpaperSelection(scope: string) {
 return pendingSelections.has(scope) || retiringLayers.has(scope) || !!stagedWallpaper(scope);
}

/** Hide only the selected layer while a prepared removal releases its media handles.
 * Persistence, cache data and sign-in ownership stay intact until native accepts.
 */
export function suspendWallpaperForRemoval(scope: string, selection: string, assetId: string) {
 if (rawFor(scope) !== selection || retiringLayers.has(scope)) return;
 for (const key of Object.keys(localStorage)) {
  if (!key.startsWith(prefix) || key === prefix + scope) continue;
  const other = parseSelection(localStorage.getItem(key));
  if (other?.mode === 'custom' && other.asset.id === assetId) return;
 }
 const current = {selection};
 retiringLayers.set(scope, current);
 window.dispatchEvent(new Event(change));
 return () => {
  if (retiringLayers.get(scope) !== current) return;
  retiringLayers.delete(scope);
  window.dispatchEvent(new Event(change));
 };
}

function persistWallpaperSelection(scope: string, value?: Selection, signInScope?: string, automatic = false) {
 const previous = parseSelection(rawFor(scope));
 const raw = value ? JSON.stringify(value) : null;
 if (raw) localStorage.setItem(prefix + scope, raw);
 else localStorage.removeItem(prefix + scope);
 retiringLayers.delete(scope);
 const intent = Symbol();
 selectionIntents.set(scope, intent);
 if (!automatic) manualChoices.set(scope, performance.now());
 pendingSelections.delete(scope);
 const pending = stagedWallpaper(scope);
 if (pending && pending.raw !== raw) pending.fail();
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
 const accepted = selectionIntents.get(scope) === intent && rawFor(scope) === raw;
 return {accepted, raw, cleanup: releasePreviousWallpaper(previous)};
}

async function releasePreviousWallpaper(previous: Selection | undefined) {
 if (previous?.mode !== 'custom') return;
 try {
  if (!keep(previous.asset.source).has(previous.asset.id)) await remove(previous.asset);
 } catch {
  /* Prune can clean later. */
 }
}

/** Returns explicit commit acceptance; asynchronous cache cleanup never decides it. */
export function commitAutomaticWallpaper(scope: string, value: Selection, signInScope: string) {
 return persistWallpaperSelection(scope, value, signInScope, true);
}

export async function setWallpaper(scope: string, value?: Selection, signInScope?: string) {
 let commit;
 try {
  commit = persistWallpaperSelection(scope, value, signInScope);
 } catch (error) {
  if (value?.mode === 'custom') await remove(value.asset).catch(() => {});
  throw error;
 }
 await commit.cleanup;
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
type WallpaperOverride = {requiresFrame: boolean; onCommitted: () => void};

export async function commitImportedWallpaper(
 scope: string,
 intent: symbol,
 asset: Asset,
 signInScope?: string,
 override?: WallpaperOverride
) {
 if (override?.requiresFrame) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  window.addEventListener('authchange', abort);
  let stage: ReturnType<typeof stageWallpaperApply> | undefined;
  let committed = false;
  try {
   if (currentWallpaperIntent(scope) !== intent) return false;
   const candidate = {mode: 'custom', asset} as const;
   stage = stageWallpaperApply(scope, candidate, controller.signal);
   await stage.ready;
   if (controller.signal.aborted || currentWallpaperIntent(scope) !== intent) return false;
   const receipt = persistWallpaperSelection(scope, candidate, signInScope);
   committed = receipt.accepted;
   if (committed) {
    stage.settle(true);
    override.onCommitted();
   }
   await receipt.cleanup;
   return committed;
  } catch (reason) {
   if (!controller.signal.aborted && currentWallpaperIntent(scope) === intent) throw reason;
   return false;
  } finally {
   window.removeEventListener('authchange', abort);
   stage?.settle(committed);
   if (!committed) await remove(asset).catch(() => {});
  }
 }
 if (currentWallpaperIntent(scope) !== intent) {
  await remove(asset).catch(() => {});
  return false;
 }
 await setWallpaper(scope, {mode: 'custom', asset}, signInScope);
 override?.onCommitted();
 return true;
}

export async function importWallpaper(
 scope: string,
 file?: File,
 workshop = false,
 signInScope?: string,
 beforeCommit?: () => Promise<WallpaperOverride | undefined> | undefined
) {
 const intent = beginWallpaperSelection(scope);
 try {
  const asset = tauri.isTauri()
   ? await (workshop ? tauri.commands.wallpapers.importWorkshop() : tauri.commands.wallpapers.importFile())
   : file
     ? await saveBrowser(file)
     : undefined;
  if (!asset) return;
  if (currentWallpaperIntent(scope) !== intent) {
   await remove(asset).catch(() => {});
   return;
  }
  const override = await beforeCommit?.();
  if ((beforeCommit && !override) || currentWallpaperIntent(scope) !== intent) {
   await remove(asset).catch(() => {});
   return;
  }
  await commitImportedWallpaper(scope, intent, asset, signInScope, override);
 } finally {
  finishWallpaperSelection(scope, intent);
 }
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
 const current = useSyncExternalStore(
  listen,
  () => {
   const stage = stagedWallpaper(scope);
   const raw = rawFor(scope);
   return stage || (scope && retiringLayers.get(scope)?.selection === raw ? null : raw);
  },
  () => null
 );
 const stage = typeof current === 'object' && current ? current : undefined;
 const resolved = useResolvedWallpaper(typeof current === 'string' ? current : (stage?.raw ?? null));
 return {...resolved, stage};
}

function useResolvedWallpaper(raw: string | null) {
 const acquisition = useMemo(() => ({raw}), [raw]);
 const selection = parseSelection(raw);
 const [resolved, setResolved] = useState<{acquisition: typeof acquisition; lease: MediaLease}>();
 useEffect(() => {
  const item = parseSelection(acquisition.raw);
  if (item?.mode !== 'custom') return;
  let active = true;
  let lease: MediaLease | undefined;
  void acquireWallpaperSource(item.asset, () => readWallpaperAsset(item.asset))
   .then(source => {
    if (!active) {
     source?.dispose();
     return;
    }
    lease = source;
    if (lease) setResolved({acquisition, lease});
   })
   .catch(() => {});
  return () => {
   active = false;
   lease?.dispose();
  };
 }, [acquisition]);
 const current = resolved?.acquisition === acquisition ? resolved.lease : undefined;
 return {selection, url: current?.url, retain: current?.retain};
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
     owner: readLocal(signInOwnerKey)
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

/** Reads the installed app resource, not the user wallpaper cache or any remote URL. */
export function useBundledWallpaper(still: boolean) {
 const [asset, setAsset] = useState<{url: string; mime: string; still: boolean}>();
 useEffect(() => {
  if (!tauri.isTauri()) return;
  let active = true;
  let url: string | undefined;
  void tauri.commands.wallpapers
   .readBundled(still)
   .then(bytes => {
    if (!active) return;
    const mime = sniff(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
    if (!mime || bytes.byteLength > assetLimit || (still && mime.startsWith('video/'))) return;
    url = URL.createObjectURL(new Blob([bytes], {type: mime}));
    setAsset({url, mime, still});
   })
   .catch(() => {});
  return () => {
   active = false;
   if (url) URL.revokeObjectURL(url);
  };
 }, [still]);
 return asset?.still === still ? asset : undefined;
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
