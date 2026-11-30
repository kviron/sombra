import {useCallback, useEffect, useRef, useState} from 'react';
import {tauri} from '@/shared/api';
import type {
 GameOverlayIntent,
 GameOverlayReply,
 GameOverlaySnapshot,
 GameOverlayStatus,
 OverlayNotice
} from '@/shared/types/game-overlay';

type Pending = {resolve: (reply: GameOverlayReply['result']) => void; reject: (error: Error) => void; timer: number};
export type OverlayRequest = (intent: GameOverlayIntent) => Promise<GameOverlayReply['result']>;

export function useGameOverlayWindow() {
 const [snapshot, setSnapshot] = useState<GameOverlaySnapshot | null>(null);
 const [status, setStatus] = useState<GameOverlayStatus>();
 const [notices, setNotices] = useState<OverlayNotice[]>([]);
 const [error, setError] = useState('');
 const pending = useRef(new Map<string, Pending>());
 const account = snapshot?.state.me.id;

 useEffect(() => {
  let active = true;
  let received = false;
  const stops: (() => void)[] = [];
  function track(subscription: Promise<() => void>) {
   return subscription.then(stop => {
    if (active) stops.push(stop);
    else stop();
   });
  }
  void (async () => {
   await Promise.all([
    track(
     tauri.events.listenCurrentWindow<GameOverlaySnapshot | null>('game-overlay-snapshot', value => {
      received = true;
      if (active) {
       setSnapshot(value);
       setNotices(items => items.filter(item => item.target.account === value?.state.me.id));
      }
     })
    ),
    track(
     tauri.events.listenCurrentWindow<GameOverlayStatus>('game-overlay-status', value => {
      if (active) setStatus(value);
     })
    ),
    track(
     tauri.events.listenCurrentWindow<OverlayNotice>('game-overlay-notice', value => {
      if (active)
       setNotices(items =>
        items.some(item => item.target.message === value.target.message) ? items : [...items.slice(-15), value]
       );
     })
    ),
    track(
     tauri.events.listenCurrentWindow<GameOverlayReply>('game-overlay-reply', reply => {
      const command = pending.current.get(reply.requestId);
      if (!command) return;
      pending.current.delete(reply.requestId);
      window.clearTimeout(command.timer);
      if (reply.error) command.reject(new Error(reply.error));
      else command.resolve(reply.result);
     })
    )
   ]);
   if (!active) return;
   await tauri.commands.gameOverlay.ready();
   const [initial, state] = await Promise.all([tauri.commands.gameOverlay.read(), tauri.commands.gameOverlay.status()]);
   if (!active) return;
   if (!received) setSnapshot(initial);
   setStatus(state);
  })().catch(reason => {
   if (active) setError(String(reason));
  });
  const commands = pending.current;
  return () => {
   active = false;
   stops.forEach(stop => stop());
   commands.forEach(command => {
    window.clearTimeout(command.timer);
    command.reject(new Error('Оверлей закрыт.'));
   });
   commands.clear();
  };
 }, []);

 const request = useCallback<OverlayRequest>(
  intent => {
   if (!account) return Promise.reject(new Error('Сессия недоступна.'));
   const requestId = crypto.randomUUID();
   return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
     pending.current.delete(requestId);
     reject(new Error('Основное окно не ответило.'));
    }, 15000);
    pending.current.set(requestId, {resolve, reject, timer});
    void tauri.commands.gameOverlay.action({...intent, requestId, account}).catch(reason => {
     window.clearTimeout(timer);
     pending.current.delete(requestId);
     reject(new Error(String(reason)));
    });
   });
  },
  [account]
 );

 const notice = notices.find(item => item.target.account === account);
 const dismissNotice = useCallback((message: string) => {
  setNotices(items => items.filter(item => item.target.message !== message));
 }, []);
 return {snapshot, status, notice, dismissNotice, error, request};
}
