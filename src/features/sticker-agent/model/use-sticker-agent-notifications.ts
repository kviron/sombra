import {useEffect, useRef} from 'react';
import {toast} from 'sonner';
import {tauri} from '@/shared/api';
import type {StickerAgentSummary} from '@/shared/types';
import {stickerAgentService} from './services/sticker-agent-service';

const openDialogs = new Set<string>();

const dialogKey = (packId: string, chatId?: string) => `${packId}:${chatId ?? 'default'}`;

export function useStickerAgentSeen(packId: string, chatId: string | undefined, turnId: string | undefined) {
 useEffect(() => {
  const key = dialogKey(packId, chatId);
  openDialogs.add(key);
  return () => {
   openDialogs.delete(key);
  };
 }, [packId, chatId]);
 useEffect(() => {
  if (!turnId) return;
  let active = true;
  const acknowledge = () => {
   if (document.hidden) return;
   const focused = tauri.isTauri() ? tauri.window.isFocused() : Promise.resolve(true);
   void focused
    .then(focused => {
     if (focused && active) return stickerAgentService.seen(packId, chatId, turnId);
    })
    .catch(() => {});
  };
  acknowledge();
  window.addEventListener('focus', acknowledge);
  document.addEventListener('visibilitychange', acknowledge);
  return () => {
   active = false;
   window.removeEventListener('focus', acknowledge);
   document.removeEventListener('visibilitychange', acknowledge);
  };
 }, [packId, chatId, turnId]);
}

export function useStickerAgentNotifications(
 account: string | undefined,
 turns: StickerAgentSummary[] | undefined,
 onOpen: (packId: string, chatId?: string) => void
) {
 const activate = useRef(onOpen);
 activate.current = onOpen;
 const seen = useRef(new Set<string>());
 const toasts = useRef(new Set<string>());
 useEffect(() => {
  const notices = toasts.current;
  const delivered = seen.current;
  return () => {
   for (const id of notices) toast.dismiss(`sticker-agent-${id}`);
   notices.clear();
   delivered.clear();
  };
 }, [account]);
 useEffect(() => {
  if (!account) return;
  const notifications =
   turns?.filter(
    turn => !turn.seen && turn.status !== 'running' && turn.status !== 'saved' && turn.status !== 'cancelled'
   ) ?? [];
  let stopped = false;
  async function deliver() {
   for (const id of toasts.current) {
    if (!notifications.some(item => item.id === id)) {
     toast.dismiss(`sticker-agent-${id}`);
     toasts.current.delete(id);
    }
   }
   if (!notifications.length) return;
   const native = tauri.isTauri();
   const focused = !document.hidden && (native ? await tauri.window.isFocused().catch(() => true) : true);
   for (const item of notifications) {
    if (stopped) return;
    if (seen.current.has(item.id)) continue;
    const title = item.status === 'review' ? 'Стикеры готовы к просмотру' : 'Агент стикерпака ответил';
    if (focused && openDialogs.has(dialogKey(item.packId, item.chatId))) continue;
    seen.current.add(item.id);
    if (native && !focused) {
     try {
      await tauri.commands.notifications.notify({
       sender: title,
       text: item.name,
       target: {account, stickerPack: item.packId}
      });
      continue;
     } catch {
      if (stopped) return;
     }
    }
    toasts.current.add(item.id);
    toast(title, {
     id: `sticker-agent-${item.id}`,
     description: item.name,
     duration: Infinity,
     closeButton: true,
     action: {label: 'Открыть диалог', onClick: () => activate.current(item.packId, item.chatId)}
    });
   }
  }
  void deliver();
  return () => {
   stopped = true;
  };
 }, [account, turns]);
}
