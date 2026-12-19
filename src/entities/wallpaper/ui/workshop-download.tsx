import {useEffect, useRef, useState} from 'react';
import {Dialog} from 'radix-ui';
import {Channel, tauri} from '@/shared/api';
import type {CatalogItem, SteamWorkshopItem, WorkshopDownloadEvent} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';

type Phase = 'preparing' | 'qr' | 'downloading' | 'complete' | 'error';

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
   className="mx-auto aspect-square w-[min(100%,225px)] bg-white [image-rendering:pixelated]"
  />
 );
}

export function WorkshopDownload({
 item,
 onComplete,
 onClose
}: {
 item: SteamWorkshopItem;
 onComplete: (entry: CatalogItem) => void;
 onClose: () => void;
}) {
 const [phase, setPhase] = useState<Phase>('preparing');
 const [error, setError] = useState('');
 const [progress, setProgress] = useState<number>();
 const [qr, setQr] = useState<string[]>([]);
 const [result, setResult] = useState<CatalogItem>();
 const [request, setRequest] = useState(1);
 const handlers = useRef(onComplete);
 handlers.current = onComplete;

 useEffect(() => {
  if (!request) return;
  const id = crypto.randomUUID();
  const updates = new Channel<WorkshopDownloadEvent>();
  let active = true;
  let started = false;
  updates.onmessage = update => {
   if (!active) return;
   if (update.state === 'qr') {
    setQr(update.rows);
    setPhase('qr');
   } else if (update.state === 'downloading') {
    setQr([]);
    setProgress(update.percent ?? undefined);
    setPhase('downloading');
   }
  };
  // StrictMode runs an initial setup/cleanup cycle synchronously; avoid
  // starting a second native process before the first cleanup can cancel it.
  void Promise.resolve().then(async () => {
   if (!active) return;
   started = true;
   setError('');
   setQr([]);
   setProgress(undefined);
   setPhase('preparing');
   try {
    const value = await tauri.commands.wallpapers.downloadWorkshopItem(item.id, id, updates);
    if (!active) return;
    started = false;
    setQr([]);
    setResult(value);
    setPhase('complete');
    handlers.current(value);
   } catch (reason) {
    if (!active) return;
    started = false;
    setQr([]);
    setError(typeof reason === 'string' ? reason : 'Не удалось скачать обои.');
    setPhase('error');
   }
  });
  return () => {
   active = false;
   updates.onmessage = () => {};
   if (started) void tauri.commands.wallpapers.cancelWorkshopDownload(id).catch(() => undefined);
  };
 }, [item.id, request]);

 return (
  <Dialog.Root open onOpenChange={open => !open && onClose()}>
   <Dialog.Portal>
    <DialogBackdrop className="z-[160]" />
    <DialogSurface className="text-foreground border-glass-line fixed top-1/2 left-1/2 z-[161] grid max-h-[90dvh] w-[min(92vw,420px)] -translate-1/2 gap-3 overflow-y-auto rounded-xl border p-4">
     <Dialog.Title className="text-sm font-semibold">Скачать обои Workshop</Dialog.Title>
     <Dialog.Description className="text-muted-foreground text-xs break-words">{item.title}</Dialog.Description>
     {phase === 'preparing' && <p role="status">Подготавливаю загрузку…</p>}
     {phase === 'qr' && (
      <>
       <p>Отсканируйте код в Steam Mobile и подтвердите вход.</p>
       <LoginQr rows={qr} />
       <p className="text-muted-foreground text-xs">
        Вход используется только для этой загрузки. Sombra не сохраняет его и не отправляет данные входа на свой сервер.
       </p>
      </>
     )}
     {phase === 'downloading' && (
      <p role="status">{progress === undefined ? 'Скачиваю обои…' : 'Скачиваю обои… ' + progress + '%'}</p>
     )}
     {phase === 'complete' && (
      <p role="status">
       {!result?.importKind
        ? 'Скачано, но Sombra не может показать этот формат или размер. Текущий фон не изменён.'
        : result.importKind === 'preview'
          ? 'Скачано. В каталоге доступно статичное превью. Текущий фон не изменён.'
          : 'Скачано. Установите фон отдельной кнопкой в каталоге.'}
      </p>
     )}
     {error && (
      <p role="alert" className="text-destructive text-xs">
       {error}
      </p>
     )}
     <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild>
       <Button type="button" size="sm" variant={phase === 'complete' ? 'default' : 'outline'}>
        {phase === 'complete' ? 'Готово' : phase === 'error' ? 'Закрыть' : 'Отмена'}
       </Button>
      </Dialog.Close>
      {phase === 'error' && (
       <Button type="button" size="sm" onClick={() => setRequest(value => value + 1)}>
        Повторить
       </Button>
      )}
     </div>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
