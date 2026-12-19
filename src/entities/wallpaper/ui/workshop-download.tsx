import {useEffect, useRef, useState} from 'react';
import {Dialog} from 'radix-ui';
import {DialogBackdrop, DialogSurface, preventNativeTitlebarOutside} from '@/shared/ui/dialog-surface';
import {Button} from '@/shared/ui/button';
import {cancelWorkshopTransfer, startWorkshopTransfer, type WorkshopTransfer} from '../model/workshop-download';

function LoginQr({rows}: {rows: string[]}) {
 const canvas = useRef<HTMLCanvasElement>(null);
 useEffect(() => {
  const size = rows.length;
  const target = canvas.current;
  if (!target || size < 29 || size > 105 || rows.some(row => row.length !== size || /[^01]/.test(row))) return;
  const context = target.getContext('2d');
  if (!context) return;
  const scale = 5;
  target.width = size * scale;
  target.height = size * scale;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, target.width, target.height);
  context.fillStyle = '#000';
  for (let y = 0; y < size; y++) {
   for (let x = 0; x < size; x++) {
    if (rows[y][x] === '1') context.fillRect(x * scale, y * scale, scale, scale);
   }
  }
 }, [rows]);
 return (
  <canvas
   ref={canvas}
   width={225}
   height={225}
   role="img"
   aria-label="QR-код авторизации Steam"
   className="mx-auto aspect-square w-[min(100%,216px)] bg-white [image-rendering:pixelated]"
  />
 );
}

let lastShownQrAttempt: string | undefined;

export function WorkshopDownloadDetails({transfer}: {transfer: WorkshopTransfer}) {
 const {state, item, attempt, cancelError, sessionNotSaved} = transfer;
 const canCancel = state.phase === 'preparing' || state.phase === 'qr' || state.phase === 'downloading';
 const retry = state.phase === 'error' || state.phase === 'canceled';
 const [showQr, setShowQr] = useState(false);
 useEffect(() => {
  if (state.phase === 'qr' && lastShownQrAttempt !== attempt) {
   lastShownQrAttempt = attempt;
   setShowQr(true);
  }
 }, [state.phase, attempt]);

 return (
  <section className="border-glass-line grid min-w-0 gap-2 border-t px-2.5 py-2 text-xs" aria-label="Загрузка Workshop">
   {state.phase === 'preparing' && <p role="status">Подготавливаю загрузку…</p>}
   {state.phase === 'qr' && (
    <>
     <p role="status">Нужно подтверждение в Steam Mobile.</p>
     <Button type="button" size="xs" variant="outline" className="justify-self-start" onClick={() => setShowQr(true)}>
      Показать QR
     </Button>
     <Dialog.Root open={showQr} onOpenChange={setShowQr}>
      <Dialog.Portal>
       <DialogBackdrop className="z-[160]" />
       <DialogSurface
        className="sombra-workshop-surface text-foreground border-glass-line fixed inset-0 z-[161] m-auto grid h-fit w-[min(90vw,360px)] gap-3 overflow-y-auto rounded-xl border p-4"
        onPointerDownOutside={preventNativeTitlebarOutside}
        onFocusOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => event.stopPropagation()}
       >
        <Dialog.Title className="text-sm font-semibold">Вход в Steam для загрузки</Dialog.Title>
        <Dialog.Description className="text-muted-foreground text-xs">
         Подтвердите QR в Steam Mobile, чтобы скачать «{item.title}».
        </Dialog.Description>
        <LoginQr rows={state.rows} />
        <Dialog.Close asChild>
         <Button type="button" variant="outline" size="sm" className="justify-self-end">
          Скрыть QR
         </Button>
        </Dialog.Close>
       </DialogSurface>
      </Dialog.Portal>
     </Dialog.Root>
    </>
   )}
   {state.phase === 'downloading' && (
    <>
     <p role="status" aria-live="polite">
      {state.percent === undefined ? 'Скачиваю…' : 'Скачиваю… ' + state.percent + '%'}
     </p>
     <progress
      className="h-1 w-full accent-current"
      aria-label={'Прогресс загрузки: ' + item.title}
      max={100}
      value={state.percent}
     />
    </>
   )}
   {state.phase === 'canceling' && <p role="status">Отменяю загрузку…</p>}
   {state.phase === 'canceled' && <p role="status">Загрузка отменена.</p>}
   {state.phase === 'error' && (
    <p className="text-destructive wrap-break-word" role="alert">
     {state.message}
    </p>
   )}
   {state.phase === 'complete' && (
    <p className="text-muted-foreground" role="status">
     {state.entry.importKind
      ? state.entry.importKind === 'preview'
        ? 'Скачано. Доступно статичное превью.'
        : 'Скачано. Фон не изменён.'
      : 'Скачано, но этот формат или размер нельзя поставить как фон.'}
    </p>
   )}
   {sessionNotSaved && <p role="status">Steam не сохранён на этом устройстве. Следующая загрузка снова попросит QR.</p>}
   {cancelError && (
    <p className="text-destructive" role="alert">
     {cancelError}
    </p>
   )}
   {canCancel && (
    <Button
     type="button"
     size="xs"
     variant="outline"
     className="justify-self-start"
     aria-label={'Отменить загрузку: ' + item.title}
     onClick={() => void cancelWorkshopTransfer(attempt)}
    >
     Отменить
    </Button>
   )}
   {retry && (
    <Button
     type="button"
     size="xs"
     variant="outline"
     className="justify-self-start"
     aria-label={'Повторить загрузку: ' + item.title}
     onClick={() => void startWorkshopTransfer(item)}
    >
     Повторить
    </Button>
   )}
  </section>
 );
}
