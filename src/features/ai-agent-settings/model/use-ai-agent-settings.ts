import {useEffect, useRef, useState} from 'react';
import {accountService} from '@/entities/account';
import type {AgentDetailMode, ChatPreferences} from '@/shared/types';

export function useAiAgentSettings(onSaved: (preferences: ChatPreferences) => void) {
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const pending = useRef(false);
 const alive = useRef(true);
 useEffect(() => {
  alive.current = true;
  return () => {
   alive.current = false;
  };
 }, []);
 return {
  busy,
  error,
  change: async (mode: AgentDetailMode) => {
   if (pending.current) return;
   pending.current = true;
   setBusy(true);
   setError('');
   try {
    const next = await accountService.setAiAgentPreferences(mode);
    if (alive.current) onSaved(next);
   } catch {
    if (alive.current) setError('Не удалось сохранить настройки ИИ-агента.');
   } finally {
    pending.current = false;
    if (alive.current) setBusy(false);
   }
  }
 };
}
