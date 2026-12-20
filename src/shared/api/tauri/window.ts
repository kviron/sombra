import {getCurrentWindow} from '@tauri-apps/api/window';
import {isTauri} from './environment';

type AppWindow = ReturnType<typeof getCurrentWindow>;
const minimizeListeners = new Set<() => void>();
export type WindowResizeDirection = Parameters<AppWindow['startResizeDragging']>[0];

async function run(action: (appWindow: AppWindow) => Promise<void>) {
 if (!isTauri()) return;
 try {
  await action(getCurrentWindow());
 } catch (error) {
  console.error('Ошибка действия с окном:', error);
 }
}

/** Всё, что приложение делает с собственным окном. */
export const window = {
 startDrag: () => run(appWindow => appWindow.startDragging()),
 minimize: () =>
  run(async appWindow => {
   await appWindow.minimize();
   minimizeListeners.forEach(listener => listener());
  }),
 toggleMaximize: () => run(appWindow => appWindow.toggleMaximize()),
 close: () => run(appWindow => appWindow.close()),
 startResize: (direction: WindowResizeDirection) => run(appWindow => appWindow.startResizeDragging(direction)),
 async isMaximized() {
  if (!isTauri()) return false;
  try {
   return await getCurrentWindow().isMaximized();
  } catch {
   return false;
  }
 },
 async isFocused() {
  if (!isTauri()) return true;
  try {
   return await getCurrentWindow().isFocused();
  } catch {
   return true;
  }
 },
 async isMinimized() {
  if (!isTauri()) return undefined;
  try {
   return await getCurrentWindow().isMinimized();
  } catch {
   return undefined;
  }
 },
 /** Window focus is independent of being minimized. Tauri has no dedicated minimize/restore event. */
 async onActivityChanged(handler: (focused?: boolean) => void, includeResize: boolean) {
  if (!isTauri()) return () => {};
  let appWindow: AppWindow;
  try {
   appWindow = getCurrentWindow();
  } catch {
   return () => {};
  }
  const changed = () => handler();
  if (includeResize) minimizeListeners.add(changed);
  const focus = appWindow.onFocusChanged(({payload}) => handler(payload)).catch(() => undefined);
  const resize = includeResize ? appWindow.onResized(changed).catch(() => undefined) : undefined;
  const [unlistenFocus, unlistenResize] = await Promise.all([focus, resize]);
  return () => {
   minimizeListeners.delete(changed);
   void Promise.allSettled([unlistenFocus?.(), unlistenResize?.()]);
  };
 },
 /** Возвращает функцию отписки; без Tauri отписываться не от чего. */
 async onResized(handler: () => void) {
  if (!isTauri()) return () => {};
  try {
   return await getCurrentWindow().onResized(handler);
  } catch {
   return () => {};
  }
 }
};
