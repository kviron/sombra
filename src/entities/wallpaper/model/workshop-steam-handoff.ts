import {useCallback, useEffect, useRef} from 'react';
import {watchWorkshopDownload} from './pending-workshop-download';

type Scan = (id: string, signal: AbortSignal) => Promise<boolean>;

/** Scoped to the open local catalog, not to the tab that presents the handoff. */
export function useWorkshopSteamHandoff(scan: Scan | undefined, sourceGeneration: number) {
 const active = useRef<ReturnType<typeof watchWorkshopDownload> | null>(null);
 useEffect(() => {
  if (!scan) return;
  const foreground = () => document.visibilityState === 'visible' && document.hasFocus();
  const watcher = watchWorkshopDownload({foreground, scan});
  const visibility = () => (foreground() ? watcher.enter() : watcher.leave());
  active.current = watcher;
  window.addEventListener('focus', watcher.enter);
  window.addEventListener('blur', watcher.leave);
  document.addEventListener('visibilitychange', visibility);
  return () => {
   active.current = null;
   watcher.dispose();
   window.removeEventListener('focus', watcher.enter);
   window.removeEventListener('blur', watcher.leave);
   document.removeEventListener('visibilitychange', visibility);
  };
  // An explicitly replaced folder can have the same display name.
 }, [scan, sourceGeneration]);

 return useCallback(
  (id: string, open: () => Promise<void>) => (active.current ? active.current.handoff(id, open) : open()),
  []
 );
}
