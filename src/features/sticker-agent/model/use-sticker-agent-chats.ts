import {useCallback, useEffect, useRef, useState} from 'react';
import type {StickerAgentChat} from '@/shared/types';
import {stickerAgentService} from './services/sticker-agent-service';

export function useStickerAgentChats(
 packId: string,
 revision: string | undefined,
 enabled: boolean,
 initialChatId?: string
) {
 const [chats, setChats] = useState<StickerAgentChat[]>();
 const [selectedId, select] = useState(initialChatId);
 const [reset, setReset] = useState(0);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const order = useRef(0);
 const pending = useRef(false);

 const refresh = useCallback(async () => {
  if (!enabled || pending.current) return;
  order.current += 1;
  const version = order.current;
  try {
   const result = await stickerAgentService.chats(packId, 'list');
   if (version !== order.current) return;
   setChats(result.chats);
   select(previous => (result.chats.some(chat => chat.id === previous) ? previous : result.chats[0]?.id));
   setError('');
  } catch (error) {
   if (version === order.current) setError(error instanceof Error ? error.message : String(error));
  }
 }, [enabled, packId]);

 useEffect(() => {
  void refresh();
  return () => {
   order.current += 1;
  };
 }, [refresh, revision]);

 const selected = chats?.find(chat => chat.id === selectedId) ?? chats?.[0];

 async function change(action: 'create' | 'clear' | 'delete') {
  if (pending.current || !chats || (action === 'create' ? chats.length >= 3 : !selected)) return false;
  pending.current = true;
  order.current += 1;
  setBusy(true);
  setError('');
  try {
   const result = await stickerAgentService.chats(packId, action, action === 'create' ? undefined : selected?.id);
   setChats(result.chats);
   select(result.chatId ?? (action === 'delete' ? result.chats[0]?.id : selected?.id));
   if (action === 'clear' || action === 'delete') setReset(epoch => epoch + 1);
   return true;
  } catch (error) {
   setError(error instanceof Error ? error.message : String(error));
   return false;
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 return {chats, selected, select, reset, busy, error, change, refresh};
}
