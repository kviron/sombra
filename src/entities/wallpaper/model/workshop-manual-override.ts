import {toast} from 'sonner';
import {prepareRotationOverride} from './rotation-store';
import {appScope} from './selection';

export function confirmPersonalWallpaperOverride(scope: string, profile?: string) {
 const stop = prepareRotationOverride(scope === appScope ? profile : undefined, () =>
  window.confirm('Остановить очередь обоев и установить выбранный фон?'));
 if (!stop) return;
 return () => {
  try { stop(); }
  catch {
   toast.error('Фон установлен, но очередь не удалось отключить.', {id: 'wallpaper-queue-override'});
  }
 };
}
