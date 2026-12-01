import {Dialog as Modal} from 'radix-ui';
import {X} from 'lucide-react';
import type {ChatState, Dialog} from '@/shared/types';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {Input} from '@/shared/ui/input';
import {Button} from '@/shared/ui/button';
import {useDialogInvite} from '../model/use-dialog-invite';

export function DialogInvite({
 chat,
 dialog,
 onSaved,
 onClose,
 restoreFocus
}: {
 chat: ChatState;
 dialog: Dialog;
 onSaved: (owner: string, dialog: Dialog) => Promise<void>;
 onClose: () => void;
 restoreFocus: () => void;
}) {
 const model = useDialogInvite(chat, dialog, onSaved, onClose);
 return (
  <Modal.Root
   open
   onOpenChange={open => {
    if (!open && !model.busy) onClose();
   }}
  >
   <Modal.Portal>
    <Modal.Overlay className="modal-backdrop" style={{zIndex: 1010}} />
    <Modal.Content
     aria-describedby={undefined}
     onCloseAutoFocus={event => {
      event.preventDefault();
      restoreFocus();
     }}
     className="conversation-info-dialog bg-background fixed top-1/2 left-1/2 z-[1011] flex max-h-[calc(100dvh-32px)] w-[min(420px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col"
     onInteractOutside={event => {
      if (model.busy) event.preventDefault();
     }}
     onEscapeKeyDown={event => {
      if (model.busy) event.preventDefault();
     }}
    >
     <header className="flex items-center justify-between border-b p-4">
      <Modal.Title className="font-semibold">Пригласить в чат</Modal.Title>
      <Button variant="ghost" size="icon-sm" aria-label="Закрыть приглашение" disabled={model.busy} onClick={onClose}>
       <X size={20} />
      </Button>
     </header>
     <div className="min-h-0 overflow-y-auto p-4">
      <Input
       aria-label="Поиск людей для приглашения"
       placeholder="Имя или логин"
       value={model.query}
       onChange={event => model.setQuery(event.target.value)}
       disabled={model.busy}
      />
      <p className="text-muted-foreground my-3 text-xs">
       Выбрано {model.selected.length} · можно добавить {model.limit}. Всего в чате до 10 участников.
      </p>
      {model.candidates.map(user => (
       <button
        type="button"
        className="hover:bg-accent flex w-full items-center gap-3 rounded-lg p-2 text-left disabled:opacity-50"
        key={user.id}
        aria-pressed={model.selected.includes(user.id)}
        disabled={model.busy || (!model.selected.includes(user.id) && model.selected.length >= model.limit)}
        onClick={() => model.toggle(user.id)}
       >
        <UserAvatar user={user} />
        <span className="min-w-0 flex-1 truncate">{user.name}</span>
        <span aria-hidden="true">{model.selected.includes(user.id) ? '✓' : '+'}</span>
       </button>
      ))}
      {!model.candidates.length && <p className="text-muted-foreground py-5 text-sm">Нет доступных участников</p>}
      {model.error && (
       <p className="text-destructive text-sm" role="alert">
        {model.error}
       </p>
      )}
     </div>
     <footer className="flex justify-end gap-2 border-t p-4">
      <Button variant="ghost" disabled={model.busy} onClick={onClose}>
       Отмена
      </Button>
      <Button disabled={model.busy || !model.selected.length} onClick={() => void model.save()}>
       {model.busy ? 'Приглашаем…' : 'Пригласить'}
      </Button>
     </footer>
    </Modal.Content>
   </Modal.Portal>
  </Modal.Root>
 );
}
