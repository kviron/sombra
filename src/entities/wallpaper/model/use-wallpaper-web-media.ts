import {useEffect} from 'react';
import {tauri} from '@/shared/api';

let revision = 0;

/** The visible owner renews permission; metadata never crosses into this WebView. */
export function useWallpaperWebMedia(token: string, raw: boolean, enabled: boolean) {
 useEffect(() => {
  if (!enabled || !tauri.isTauri() || !/Windows/i.test(navigator.userAgent)) return;
  let active = true;
  let pending = false;
  let requested = false;
  const update = (state: boolean) =>
   tauri.commands.wallpapers.setWebMedia(token, raw, state, ++revision).then(
    () => true,
    () => false
   );
  const refresh = () => {
   if (!active || pending) return;
   const eligible = !document.hidden;
   if (!eligible && !requested) return;
   pending = true;
   // Mark an enable before IPC: cleanup must revoke even if the request has not resolved.
   if (eligible) requested = true;
   void update(eligible).then(success => {
    pending = false;
    if (!active) return;
    if (success && !eligible) requested = false;
    // Visibility may have changed while a renewal/revoke was pending.
    if (eligible === document.hidden) refresh();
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
