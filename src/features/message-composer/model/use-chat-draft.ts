import {useEffect, useMemo} from 'react';
import {useStore} from 'zustand';
import {editMentionDraft, type MentionDraft} from '@/entities/message';
import {createDraftSession, persistentKey, type PersistedDraft} from './chat-draft-storage';

const confirmedEvent = 'sombra:draft-confirmed';

/** Session lifetime matches the outbox. A return to the same account reads the durable draft again. */
export function useChatDraft(destination: string, ownerSession: string) {
 // The owner session is intentionally the cache lifetime key, including same-account reauth.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 const session = useMemo(() => createDraftSession(() => localStorage), [ownerSession]);
 const mentionDraft = useStore(session.store, drafts => drafts[destination]) ?? session.read(destination);
 const getMentionDraft = () => session.current(destination);
 useEffect(() => {
  function sync(event: StorageEvent) {
   session.sync(event.key, destination);
  }
  const acknowledged = (event: Event) => {
   const {key, revision} = (event as CustomEvent<{key?: unknown; revision?: unknown}>).detail ?? {};
   if (typeof key === 'string' && persistentKey(key) && typeof revision === 'string')
    session.acknowledge(key, {revision});
  };
  window.addEventListener('storage', sync);
  window.addEventListener(confirmedEvent, acknowledged);
  return () => {
   window.removeEventListener('storage', sync);
   window.removeEventListener(confirmedEvent, acknowledged);
  };
 }, [destination, session]);
 const setMentionDraft = (next: MentionDraft) => session.save(destination, {...next, revision: crypto.randomUUID()});
 const setDraft = (text: string) => {
  const next = editMentionDraft(getMentionDraft(), text);
  if (next !== getMentionDraft()) setMentionDraft(next);
 };
 const confirmSent = (key: string, sent: Pick<PersistedDraft, 'revision'>) => {
  session.confirmSent(key, sent);
  if (sent.revision) window.dispatchEvent(new CustomEvent(confirmedEvent, {detail: {key, revision: sent.revision}}));
 };
 const clearSent = (id: string, sent: PersistedDraft) => {
  session.queueSent(id, sent);
  confirmSent(id, sent);
 };
 return {
  draft: mentionDraft.text,
  getMentionDraft,
  setDraft,
  setMentionDraft,
  clearSent,
  queueSent: session.queueSent,
  confirmSent
 };
}
