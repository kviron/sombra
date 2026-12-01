import {useCallback, useEffect, useRef, useState} from 'react';
import type {Sticker} from '@/shared/types';
import {botStickerService} from './services/bot-sticker-service';

export function useBotStickers(bot: string, supported: boolean) {
 const [items, setItems] = useState<Sticker[]>([]);
 const [busy, setBusy] = useState(true);
 const [error, setError] = useState('');
 const epoch = useRef(0);
 const alive = useRef(false);
 const refresh = useCallback(async () => {
  if (!supported) return;
  const request = ++epoch.current;
  try {
   const result = await botStickerService.list(bot);
   if (alive.current && request === epoch.current) {
    setItems(result.stickers);
    setError('');
   }
  } catch (reason) {
   if (alive.current && request === epoch.current)
    setError(reason instanceof Error ? reason.message : 'Не удалось загрузить стикеры бота.');
   throw reason;
  } finally {
   if (alive.current && request === epoch.current) setBusy(false);
  }
 }, [bot, supported]);
 useEffect(() => {
  alive.current = true;
  void refresh().catch(() => {});
  return () => {
   alive.current = false;
  };
 }, [refresh]);
 return {items, busy, error, refresh};
}
