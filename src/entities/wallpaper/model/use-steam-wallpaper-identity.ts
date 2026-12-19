import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {tauri} from '@/shared/api';

// OpenID confirms an identity only. Keep the existing per-profile, in-memory lifetime.
const confirmed = new Map<string, string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
 listeners.add(listener);
 return () => listeners.delete(listener);
}
function changeConfirmation(scope: string, steamId?: string) {
 if (steamId) confirmed.set(scope, steamId);
 else confirmed.delete(scope);
 listeners.forEach(listener => listener());
}

type Attempt = {scope: string; id: string};
export function useSteamWallpaperIdentity(scope?: string) {
 const available = !!scope && tauri.isTauri();
 const active = useRef<Attempt | undefined>(undefined);
 const [pendingScope, setPendingScope] = useState<string>();
 const [failure, setFailure] = useState<{scope: string; message: string}>();
 const steamId = useSyncExternalStore(
  subscribe,
  () => (scope && available ? confirmed.get(scope) : undefined),
  () => undefined
 );
 const abort = useCallback((owner?: string) => {
  const attempt = active.current;
  if (!attempt || attempt.scope !== owner) return;
  active.current = undefined;
  setPendingScope(previous => (previous === owner ? undefined : previous));
  void tauri.commands.wallpapers.steamCancel(attempt.id).catch(() => {});
 }, []);
 useEffect(() => () => abort(scope), [abort, scope]);

 async function connect() {
  if (!available || !scope || active.current || confirmed.has(scope)) return;
  const attempt = {scope, id: crypto.randomUUID()};
  active.current = attempt;
  setPendingScope(scope);
  setFailure(undefined);
  try {
   const id = await tauri.commands.wallpapers.steamSignIn(attempt.id);
   if (active.current !== attempt) return;
   if (!/^[1-9]\d{0,19}$/.test(id)) throw new Error('Steam не подтвердил аккаунт.');
   changeConfirmation(scope, id);
  } catch (error) {
   if (active.current === attempt) {
    setFailure({scope, message: error instanceof Error ? error.message : String(error)});
   }
  } finally {
   if (active.current === attempt) {
    active.current = undefined;
    setPendingScope(undefined);
   }
  }
 }

 return {
  available,
  steamId,
  pending: !!scope && pendingScope === scope,
  error: failure?.scope === scope ? failure?.message : undefined,
  connect,
  cancel() {
   abort(scope);
   setPendingScope(undefined);
   setFailure(undefined);
  },
  reset() {
   if (scope && available) changeConfirmation(scope);
  }
 };
}

export type SteamWallpaperIdentity = ReturnType<typeof useSteamWallpaperIdentity>;
