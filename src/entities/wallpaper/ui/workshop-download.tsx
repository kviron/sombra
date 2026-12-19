import {useEffect, useRef, useState} from 'react';
import {Dialog} from 'radix-ui';
import {CircleAlert, QrCode, RotateCcw} from 'lucide-react';
import {DialogBackdrop, DialogSurface, preventNativeTitlebarOutside} from '@/shared/ui/dialog-surface';
import {Button} from '@/shared/ui/button';
import {MediaTransferIndicator} from '@/shared/ui/media-transfer-indicator';
import {TooltipLabel} from '@/shared/ui/tooltip';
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

const overlayButton =
 'pointer-events-auto rounded-full bg-black/80 text-white hover:bg-black hover:text-white focus-visible:ring-white';

export function WorkshopDownloadOverlay({transfer}: {transfer: WorkshopTransfer}) {
 const {state, item, attempt, cancelError, sessionNotSaved} = transfer;
 const canCancel = state.phase === 'preparing' || state.phase === 'qr' || state.phase === 'downloading';
 const retry = state.phase === 'error' || state.phase === 'canceled';
 const [shownQr, setShownQr] = useState<string>();
 useEffect(() => {
  if (state.phase === 'qr' && lastShownQrAttempt !== attempt) {
   lastShownQrAttempt = attempt;
   setShownQr(attempt);
  }
 }, [state.phase, attempt]);
 const showQr = shownQr === attempt;
 const setShowQr = (open: boolean) => setShownQr(open ? attempt : undefined);

 const sessionWarning = sessionNotSaved ? 'Вход в Steam не сохранён. Следующая загрузка снова попросит QR.' : undefined;
 const status =
  state.phase === 'preparing'
   ? 'Подготавливаю загрузку…'
   : state.phase === 'qr'
     ? 'Нужно подтверждение в Steam Mobile.'
     : state.phase === 'canceling'
       ? 'Отменяю загрузку…'
       : state.phase === 'canceled'
         ? 'Загрузка отменена.'
         : state.phase === 'complete'
           ? state.entry.importKind === 'preview'
             ? 'Скачано. Доступно статичное превью.'
             : state.entry.importKind
               ? 'Скачано. Фон не изменён.'
               : 'Скачано, но этот формат или размер нельзя поставить как фон.'
           : undefined;
 const warning = cancelError || (state.phase === 'error' ? state.message : sessionWarning);

 return (
  <div
   data-slot="workshop-download-overlay"
   className="pointer-events-none absolute inset-0 z-20 grid place-items-center"
  >
   {status && (
    <span role="status" className="sr-only">
     {status}
    </span>
   )}
   {warning && (
    <>
     <TooltipLabel content={warning}>
      <Button
       type="button"
       size="icon-xs"
       variant="ghost"
       aria-label={warning}
       className={overlayButton + ' absolute top-1 left-1/2 -translate-x-1/2'}
      >
       <CircleAlert aria-hidden="true" />
      </Button>
     </TooltipLabel>
     <span role={cancelError || state.phase === 'error' ? 'alert' : 'status'} className="sr-only">
      {warning}
     </span>
    </>
   )}
   {(canCancel || state.phase === 'canceling') && (
    <div className="relative">
     <MediaTransferIndicator
      label={'Прогресс загрузки: ' + item.title}
      percent={state.phase === 'downloading' ? state.percent : undefined}
      cancel={
       canCancel
        ? {label: 'Отменить загрузку: ' + item.title, onClick: () => void cancelWorkshopTransfer(attempt)}
        : undefined
      }
     />
     {state.phase === 'qr' && (
      <TooltipLabel content="Показать QR">
       <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Показать QR"
        className={overlayButton + ' absolute top-1/2 left-full ml-1 -translate-y-1/2'}
        onClick={() => setShowQr(true)}
       >
        <QrCode aria-hidden="true" />
       </Button>
      </TooltipLabel>
     )}
    </div>
   )}
   {state.phase === 'qr' && (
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
   )}
   {retry && (
    <TooltipLabel content="Повторить загрузку">
     <Button
      type="button"
      size="icon"
      variant="ghost"
      className={overlayButton}
      aria-label={'Повторить загрузку: ' + item.title}
      onClick={() => void startWorkshopTransfer(item)}
     >
      <RotateCcw aria-hidden="true" />
     </Button>
    </TooltipLabel>
   )}
  </div>
 );
}
