import {useState, type FormEvent} from 'react';
import {Dialog} from 'radix-ui';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';

export function RegisterGameDialog({
 onClose,
 onRegister,
 onRestoreFocus
}: {
 onClose: () => void;
 onRegister: (name: string) => Promise<unknown>;
 onRestoreFocus: () => void;
}) {
 const [name, setName] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');

 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const gameName = name.trim();
  if (busy || !gameName) return;

  setBusy(true);
  setError('');
  try {
   await onRegister(gameName);
   onClose();
  } catch (reason) {
   setError(typeof reason === 'string' ? reason : 'Не удалось добавить игру. Откройте её окно и повторите попытку.');
   setBusy(false);
  }
 }

 return (
  <Dialog.Root open onOpenChange={open => !open && !busy && onClose()}>
   <Dialog.Portal>
    <DialogBackdrop className="z-[110]" />
    <DialogSurface
     className="fixed top-1/2 left-1/2 z-[111] w-[min(400px,calc(100%-32px))] -translate-1/2 rounded-xl border p-5"
     onCloseAutoFocus={event => {
      event.preventDefault();
      onRestoreFocus();
     }}
    >
     <Dialog.Title className="text-base font-semibold">Добавить игру</Dialog.Title>
     <Dialog.Description className="text-muted-foreground mt-1 text-sm">
      Перед добавлением переключитесь в окно игры и вернитесь в Сомбру.
     </Dialog.Description>
     <form className="mt-4 grid gap-2" onSubmit={event => void submit(event)}>
      <label htmlFor="register-game-name" className="text-sm font-medium">
       Название игры
      </label>
      <Input
       id="register-game-name"
       value={name}
       onChange={event => setName(event.target.value)}
       maxLength={80}
       disabled={busy}
       required
      />
      {error && (
       <p role="alert" className="text-destructive text-sm">
        {error}
       </p>
      )}
      <div className="mt-2 flex justify-end gap-2">
       <Dialog.Close asChild>
        <Button type="button" variant="ghost" disabled={busy}>
         Отмена
        </Button>
       </Dialog.Close>
       <Button type="submit" disabled={busy || !name.trim()}>
        Добавить
       </Button>
      </div>
     </form>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
