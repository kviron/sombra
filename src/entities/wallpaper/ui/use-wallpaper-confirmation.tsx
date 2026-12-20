import {useEffect, useRef, useState} from 'react';
import {AlertDialog} from 'radix-ui';
import {Button} from '@/shared/ui/button';
import {AlertBackdrop, AlertSurface} from '@/shared/ui/dialog-surface';

export function useWallpaperConfirmation() {
 const pending = useRef<((accepted: boolean) => void) | null>(null);
 const [prompt, setPrompt] = useState('');
 const returnFocus = useRef<HTMLElement | null>(null);

 useEffect(
  () => () => {
   pending.current?.(false);
   pending.current = null;
  },
  []
 );

 function confirm(message: string) {
  if (pending.current) return Promise.resolve(false);
  returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return new Promise<boolean>(resolve => {
   pending.current = resolve;
   setPrompt(message);
  });
 }
 function finish(accepted: boolean) {
  const resolve = pending.current;
  pending.current = null;
  setPrompt('');
  resolve?.(accepted);
 }

 const confirmation = (
  <AlertDialog.Root
   open={!!prompt}
   onOpenChange={open => {
    if (!open) finish(false);
   }}
  >
   <AlertDialog.Portal>
    <AlertBackdrop className="z-[1100]" />
    <AlertSurface
     className="bg-popover text-popover-foreground fixed top-1/2 left-1/2 z-[1101] grid w-[min(420px,90vw)] -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl border p-5 shadow-xl"
     onCloseAutoFocus={event => {
      event.preventDefault();
      returnFocus.current?.focus();
     }}
    >
     <AlertDialog.Title className="font-semibold">Подтвердите действие</AlertDialog.Title>
     <AlertDialog.Description className="text-muted-foreground text-sm">{prompt}</AlertDialog.Description>
     <div className="flex justify-end gap-2">
      <AlertDialog.Cancel asChild>
       <Button variant="outline">Отмена</Button>
      </AlertDialog.Cancel>
      <AlertDialog.Action asChild>
       <Button onClick={() => finish(true)}>Подтвердить</Button>
      </AlertDialog.Action>
     </div>
    </AlertSurface>
   </AlertDialog.Portal>
  </AlertDialog.Root>
 );
 return {confirm, confirmation};
}
