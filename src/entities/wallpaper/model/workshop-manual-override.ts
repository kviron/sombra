import {toast} from 'sonner';
import {prepareRotationOverride} from './rotation-store';
import {appScope} from './selection';

export async function confirmPersonalWallpaperOverride(
 scope: string,
 profile: string | undefined,
 confirm: (message: string) => Promise<boolean>
) {
 const override = await prepareRotationOverride(scope === appScope ? profile : undefined, () =>
  confirm('Остановить очередь обоев и установить выбранный фон?')
 );
 if (!override) return;
 return {
  requiresFrame: override.requiresFrame,
  onCommitted: () => {
   try {
    override.stop();
   } catch {
    toast.error('Фон установлен, но очередь не удалось отключить.', {id: 'wallpaper-queue-override'});
   }
  }
 };
}
