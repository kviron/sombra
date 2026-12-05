import {useCallback, useEffect, useRef, useState} from 'react';
import type {StickerAgentChat} from '@/shared/types';
import {stickerAgentService} from './services/sticker-agent-service';

export function useStickerAgentChats(packId: string, revision: string | undefined, enabled: boolean) {
 const [chats, setChats] = useState<StickerAgentChat[]>();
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

 const selected = chats?.[0];

 async function clear() {
  if (pending.current || !selected) return false;
  pending.current = true;
  order.current += 1;
  setBusy(true);
  setError('');
  try {
   const result = await stickerAgentService.chats(packId, 'clear', selected.id);
   setChats(result.chats);
   setReset(epoch => epoch + 1);
   return true;
  } catch (error) {
   setError(error instanceof Error ? error.message : String(error));
   return false;
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 return {loaded: !!chats, selected, reset, busy, error, clear, refresh};
}
