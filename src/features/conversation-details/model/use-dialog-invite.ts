import {useEffect, useRef, useState} from 'react';
import {conversationService} from '@/entities/conversation';
import type {ChatState, Dialog} from '@/shared/types';

export function useDialogInvite(
 chat: ChatState,
 dialog: Dialog,
 onSaved: (owner: string, dialog: Dialog) => Promise<void>,
 onClose: () => void
) {
 const [query, setQuery] = useState('');
 const [selected, setSelected] = useState<string[]>([]);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const alive = useRef(true),
  pending = useRef(false),
  current = useRef(dialog);
 current.current = dialog;
 useEffect(() => {
  alive.current = true;
  const invalidate = () => {
   alive.current = false;
  };
  window.addEventListener('authchange', invalidate);
  return () => {
   alive.current = false;
   window.removeEventListener('authchange', invalidate);
  };
 }, []);
 const limit = Math.max(0, 10 - dialog.members.length);
 const candidates = chat.users.filter(
  user =>
   user.id !== chat.me.id &&
   !user.bot &&
   !dialog.members.includes(user.id) &&
   `${user.name} ${user.username || ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
 );
 async function save() {
  if (pending.current || !selected.length || selected.length > limit) return;
  pending.current = true;
  setBusy(true);
  setError('');
  try {
   const result = await conversationService.invite({
    dialog: dialog.id,
    revision: current.current.revision || 0,
    members: selected
   });
   if (!alive.current) return;
   await onSaved(chat.me.id, result);
   if (alive.current) onClose();
  } catch (reason) {
   if (alive.current) setError(reason instanceof Error ? reason.message : 'Не удалось пригласить участников');
  } finally {
   pending.current = false;
   if (alive.current) setBusy(false);
  }
 }
 return {
  query,
  setQuery,
  selected,
  busy,
  error,
  candidates,
  limit,
  save,
  toggle: (id: string) =>
   setSelected(previous =>
    previous.includes(id)
     ? previous.filter(item => item !== id)
     : previous.length < limit
       ? [...previous, id]
       : previous
   )
 };
}
