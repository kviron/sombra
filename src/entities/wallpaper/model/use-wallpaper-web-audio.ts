import {useEffect} from 'react';
import {tauri} from '@/shared/api';

let revision = 0;

/** Only the opt-in, presented layer renews its native audio lease. */
export function useWallpaperWebAudio(token: string, raw: boolean, enabled: boolean) {
 useEffect(() => {
  if (!enabled) return;
  let active = true;
  let pending = false;
  let requested = false;
  const update = (state: boolean) => {
   requested = state;
   return tauri.commands.wallpapers.setWebAudio(token, raw, state, ++revision).catch(() => undefined);
  };
  const refresh = () => {
   if (!active || pending) return;
   const eligible = !document.hidden;
   if (!eligible && !requested) return;
   pending = true;
   void update(eligible).finally(() => {
    pending = false;
    if (active && document.hidden && requested) refresh();
   });
  };
  const timer = window.setInterval(refresh, 550);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => {
   active = false;
   window.clearInterval(timer);
   document.removeEventListener('visibilitychange', refresh);
   if (requested) void update(false);
  };
 }, [token, raw, enabled]);
}
