import {listen as tauriListen, type UnlistenFn} from '@tauri-apps/api/event';
import {getCurrentWebviewWindow} from '@tauri-apps/api/webviewWindow';
import {isTauri} from './environment';

export type {UnlistenFn};

function listenOverlay<T>(event: string, handler: (payload: T) => void): UnlistenFn {
 const receiver = (message: Event) => handler((message as CustomEvent<T>).detail);
 window.addEventListener(event, receiver);
 return () => window.removeEventListener(event, receiver);
}

/** Подписки на события окна: наружу отдаём уже распакованный payload. */
export const events = {
 async listen<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  if (event.startsWith('game-overlay-')) return listenOverlay(event, handler);
  return tauriListen<T>(event, message => handler(message.payload));
 },

 /** Событие приходит в конкретное окно — так работает попап уведомлений. */
 async listenCurrentWindow<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  if (event.startsWith('game-overlay-')) return listenOverlay(event, handler);
  return getCurrentWebviewWindow().listen<T>(event, message => handler(message.payload));
 }
};
