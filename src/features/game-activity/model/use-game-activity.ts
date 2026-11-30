import {useEffect, useState} from 'react';
import {tauri} from '@/shared/api/tauri';
import type {GameOverlayStatus} from '@/shared/types/game-overlay';

export function useGameActivity() {
 const [status, setStatus] = useState<GameOverlayStatus | null>(null);

 useEffect(() => {
  if (!tauri.isTauri() || !navigator.userAgent.includes('Windows')) return;

  let disposed = false;
  let receivedStatus = false;
  let unsubscribe: (() => void) | undefined;

  void (async () => {
   const unlisten = await tauri.events.listen<GameOverlayStatus>('game-overlay-status', next => {
    receivedStatus = true;
    if (!disposed) setStatus(next);
   });

   if (disposed) {
    unlisten();
    return;
   }

   unsubscribe = unlisten;
   const initialStatus = await tauri.commands.gameOverlay.status();
   if (!disposed && !receivedStatus) setStatus(initialStatus);
  })().catch(() => {
   // Older desktop builds may lack the detector command.
  });

  return () => {
   disposed = true;
   unsubscribe?.();
  };
 }, []);

 return {
  status,
  setEnabled: tauri.commands.gameOverlay.setEnabled,
  registerCurrent: tauri.commands.gameOverlay.registerCurrent
 };
}
