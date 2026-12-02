import {useEffect} from 'react';
import {useStore} from 'zustand';
import {stateEventsService} from '@/shared/api';
import {chatSnapshotActions, chatSnapshotStore} from './chat-state';

/**
 * Один владелец снимка для чата и оверлея: SSE, восстановление и резервный опрос.
 */
export function useChatState() {
 const {snapshot, error, busy} = useStore(chatSnapshotStore);

 useEffect(() => {
  let active = true;
  const sync = stateEventsService.start(() => chatSnapshotActions.load(() => active, true));
  const shown = () => {
   if (document.visibilityState === 'visible') sync.wake();
  };
  document.addEventListener('visibilitychange', shown);
  window.addEventListener('online', sync.wake);
  return () => {
   active = false;
   sync.stop();
   document.removeEventListener('visibilitychange', shown);
   window.removeEventListener('online', sync.wake);
   // Страница закрылась: чужой сеанс не должен увидеть снапшот прошлого.
   chatSnapshotActions.reset();
  };
 }, []);

 return {
  state: snapshot,
  error,
  busy,
  actions: {
   setError: chatSnapshotActions.setError,
   clearError: chatSnapshotActions.clearError,
   refresh: chatSnapshotActions.refresh,
   applyState: chatSnapshotActions.applyState,
   savedDialogMetadata: chatSnapshotActions.savedDialogMetadata,
   applyChatPreferences: chatSnapshotActions.applyChatPreferences,
   mediaSaved: chatSnapshotActions.mediaSaved,
   equipProfileEffect: chatSnapshotActions.equipProfileEffect
  }
 };
}

export type ChatStateModel = ReturnType<typeof useChatState>;
