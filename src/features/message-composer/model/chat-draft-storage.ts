import type {MentionDraft} from '@/entities/message';
import {createStore} from 'zustand/vanilla';

const prefix = 'sombra.chat.draft.v1:';
export type PersistedDraft = MentionDraft & {revision?: string};
export const emptyDraft: PersistedDraft = {text: '', mentions: []};

export function persistentKey(key: string) {
 try {
  const scope: unknown = JSON.parse(key);
  if (Array.isArray(scope) && scope.length === 2 && scope.every(part => typeof part === 'string' && part.length))
   return prefix + key;
 } catch {
  // Invalid scopes never share a storage slot.
 }
}

/** Scope of a storage change; unrelated keys and malformed keys must not invalidate drafts. */
export function changedDraftScopes(storageKey: string | null, known: readonly string[]): string[] {
 if (storageKey === null) return known.filter(key => !!persistentKey(key));
 return known.filter(key => persistentKey(key) === storageKey);
}

export function readChatDraft(key: string, storage: Pick<Storage, 'getItem'>): PersistedDraft {
 const slot = persistentKey(key);
 if (!slot) return emptyDraft;
 try {
  const value = JSON.parse(storage.getItem(slot) ?? 'null') as Partial<PersistedDraft> | null;
  if (typeof value?.text !== 'string' || !value.text) return emptyDraft;
  const text = value.text;
  const mentions = Array.isArray(value.mentions)
   ? value.mentions
      .filter(
       m =>
        m &&
        typeof m.userId === 'string' &&
        !!m.userId &&
        Number.isInteger(m.start) &&
        Number.isInteger(m.end) &&
        m.start >= 0 &&
        m.end > m.start &&
        m.end <= text.length &&
        text[m.start] === '@'
      )
      .sort((a, b) => a.start - b.start)
   : [];
  let end = 0;
  return {
   text,
   ...(typeof value.revision === 'string' ? {revision: value.revision} : {}),
   mentions: mentions.filter(m => {
    if (m.start < end) return false;
    end = m.end;
    return true;
   })
  };
 } catch {
  return emptyDraft;
 }
}

export function writeChatDraft(key: string, draft: PersistedDraft, storage: Pick<Storage, 'setItem' | 'removeItem'>) {
 const slot = persistentKey(key);
 if (!slot) return;
 try {
  if (draft.text) storage.setItem(slot, JSON.stringify(draft));
  else storage.removeItem(slot);
 } catch {
  // Storage disabled or quota exhausted: the current in-memory draft still works.
 }
}

/** Confirmation can delete only the exact persisted revision submitted to the server. */
export function confirmChatDraft(
 key: string,
 sent: Pick<PersistedDraft, 'revision'>,
 storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
) {
 if (sent.revision && readChatDraft(key, storage).revision === sent.revision) writeChatDraft(key, emptyDraft, storage);
}

/** The optimistic blank after queueing is only valid for this mounted owner/session's outbox. */
export function createDraftSession(storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
 const store = createStore<Record<string, PersistedDraft>>(() => ({}));
 const cache = new Map<string, PersistedDraft>();
 function load(key: string) {
  try {
   return readChatDraft(key, storage());
  } catch {
   return emptyDraft;
  }
 }
 function read(key: string) {
  let value = cache.get(key);
  if (!value) {
   value = load(key);
   cache.set(key, value);
  }
  return value;
 }
 const current = (key: string) => store.getState()[key] ?? read(key);
 function remember(key: string, value: PersistedDraft) {
  cache.set(key, value);
  store.setState({[key]: value});
 }
 return {
  store,
  read,
  current,
  save(key: string, value: PersistedDraft) {
   remember(key, value);
   try {
    writeChatDraft(key, value, storage());
   } catch {
    // The active draft remains editable even without persistent storage.
   }
  },
  queueSent(key: string, sent: PersistedDraft) {
   if (sent.text && current(key) === sent) remember(key, emptyDraft);
  },
  acknowledge(key: string, sent: Pick<PersistedDraft, 'revision'>) {
   const known = store.getState()[key] ?? cache.get(key);
   if (sent.revision && known?.revision === sent.revision) remember(key, emptyDraft);
  },
  confirmSent(key: string, sent: Pick<PersistedDraft, 'revision'>) {
   if (sent.revision && current(key).revision === sent.revision) remember(key, emptyDraft);
   try {
    confirmChatDraft(key, sent, storage());
   } catch {
    // Failed storage cleanup must not overwrite an in-memory revision.
   }
  },
  sync(storageKey: string | null, destination: string) {
   const keys = new Set([destination, ...cache.keys(), ...Object.keys(store.getState())]);
   for (const key of changedDraftScopes(storageKey, [...keys])) {
    const next = load(key);
    const previous = store.getState()[key] ?? cache.get(key);
    cache.set(key, next);
    if (JSON.stringify(next) !== JSON.stringify(previous)) store.setState({[key]: next});
   }
  }
 };
}
