import {useCallback, useEffect, useRef, useState} from 'react';
import {tauri} from '@/shared/api';
import type {GameOverlayAction, GameOverlayReply, GameOverlayStatus, OverlayNotice} from '@/shared/types/game-overlay';
import {chatSnapshotActions} from './chat-state';
import {dispatchGameOverlayAction} from './game-overlay-dispatch';
import {overlayProjection, snapshotKey, type OverlayBridgeOptions} from './game-overlay-projection';

const isDesktopWindows = () => tauri.isTauri() && /Windows/i.test(navigator.userAgent);

export function useGameOverlayBridge(options: OverlayBridgeOptions) {
 const current = useRef(options);
 current.current = options;
 const [status, setStatus] = useState<GameOverlayStatus>();
 const [route, setRoute] = useState<{account: string; channel: string}>();
 const opened = route?.account === options.state?.me.id ? route?.channel : undefined;
 const selection = useRef(opened);
 selection.current = opened;
 const last = useRef<string>(undefined);
 const earlier = useRef(new Map<string, Set<string>>());
 const uploaded = useRef(new Map<string, string>());
 const account = options.state?.me.id;
 const noticeTargets = useRef(new Map<string, OverlayNotice['target']>());

 const offerNotice = useCallback(async (notice: OverlayNotice) => {
  if (!isDesktopWindows() || current.current.state?.me.id !== notice.target.account) return false;
  const targets = noticeTargets.current;
  if (targets.size >= 24) {
   const oldest = targets.keys().next().value;
   if (oldest) targets.delete(oldest);
  }
  targets.set(notice.target.message, notice.target);
  const accepted = await tauri.commands.gameOverlay.notice(notice).catch(() => false);
  if (!accepted) targets.delete(notice.target.message);
  return accepted;
 }, []);

 useEffect(() => {
  earlier.current.clear();
  uploaded.current.clear();
  noticeTargets.current.clear();
  last.current = undefined;
  if (!account) setRoute(undefined);
 }, [account]);

 useEffect(() => {
  if (!isDesktopWindows()) return;
  let active = true;
  let unlisten: (() => void) | undefined;
  void tauri.events
   .listen<GameOverlayStatus>('game-overlay-status', next => {
    if (active) setStatus(next);
   })
   .then(stop => {
    if (active) unlisten = stop;
    else stop();
   })
   .catch(() => {});
  void tauri.commands.gameOverlay
   .status()
   .then(next => {
    if (active) setStatus(next);
   })
   .catch(() => {});
  return () => {
   active = false;
   unlisten?.();
   void tauri.commands.gameOverlay.publish(null).catch(() => {});
  };
 }, []);

 useEffect(() => {
  if (!account || !status?.enabled || status.mode === 'hidden') return;
  let alive = true;
  const pollHidden = () => {
   if (document.visibilityState === 'hidden') void chatSnapshotActions.load(() => alive, true);
  };
  pollHidden();
  const timer = window.setInterval(pollHidden, 2000);
  document.addEventListener('visibilitychange', pollHidden);
  return () => {
   alive = false;
   window.clearInterval(timer);
   document.removeEventListener('visibilitychange', pollHidden);
  };
 }, [account, status?.enabled, status?.mode]);

 useEffect(() => {
  if (!status || !isDesktopWindows()) return;
  const snapshot = overlayProjection(options, opened);
  const key = snapshotKey(snapshot);
  if (last.current === key) return;
  last.current = key;
  void tauri.commands.gameOverlay.publish(snapshot).catch(() => {
   if (last.current === key) last.current = undefined;
  });
 });

 useEffect(() => {
  if (!isDesktopWindows()) return;
  let listening = true;
  let unlisten: (() => void) | undefined;

  void tauri.events
   .listenCurrentWindow<GameOverlayAction>('game-overlay-action', action => {
    if (!listening || typeof action?.requestId !== 'string') return;
    const reply = (data: Omit<GameOverlayReply, 'requestId'>) => {
     if (!listening || current.current.state?.me.id !== action.account) return;
     void tauri.commands.gameOverlay.reply({requestId: action.requestId, ...data}).catch(() => {});
    };
    void dispatchGameOverlayAction(action, {
     current: () => current.current,
     selection,
     setRoute,
     noticeTargets: noticeTargets.current,
     uploaded: uploaded.current,
     earlier: earlier.current
    }).then(
     result => reply({result}),
     error => reply({error: String(error instanceof Error ? error.message : error)})
    );
   })
   .then(stop => {
    if (listening) unlisten = stop;
    else stop();
   })
   .catch(() => {});
  return () => {
   listening = false;
   unlisten?.();
  };
 }, []);
 return offerNotice;
}
