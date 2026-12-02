import {useEffect, useRef, useState, type ClipboardEvent, type FormEvent} from 'react';
import {ImagePlus, Send, X} from 'lucide-react';
import {stickerService} from '@/entities/sticker';
import {AssistantComposer} from '@/features/message-composer';
import type {ChatState} from '@/shared/types';
import type {StickerDraft} from '@/shared/types/sticker-draft';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {SettingsField} from '@/shared/ui/settings-field';

const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const statusText = {
 queued: 'Запрос в очереди',
 running: 'Агент создаёт стикеры',
 failed: 'Генерация не завершилась. Попробуйте ещё раз.',
 applied: 'Сохранено в наборе'
};
const errors: Record<string, string> = {
 STICKER_DRAFT_BUSY: 'Дождитесь текущей генерации или попробуйте позже.',
 STICKER_DRAFT_PACK_EXISTS: 'Набор с таким названием уже есть. Откройте его в редакторе.',
 STICKER_DRAFT_NOT_FOUND: 'Набор удалён или срок хранения черновика истёк.',
 STICKER_DRAFT_DISABLED: 'Генерация на сервере недоступна.'
};
const message = (error: unknown) =>
 (error instanceof Error && (errors[error.message] || error.message)) || 'Не удалось выполнить запрос.';

async function prepareReference(file: File) {
 if (!imageTypes.includes(file.type) || file.size > 8 * 1024 * 1024)
  throw new Error('Референс должен быть изображением PNG, JPEG или WebP до 8 МБ.');
 const bitmap = await createImageBitmap(file);
 try {
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Не удалось подготовить изображение.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = canvas.toDataURL('image/webp', 0.82);
  if (!image.startsWith('data:image/webp;base64,') || image.length > 350000)
   throw new Error('Не удалось сжать референс до 256 КБ.');
  return image;
 } finally {
  bitmap.close();
 }
}

type Turn = {prompt: string; draft: StickerDraft; name: string};
type Props = {
 state: ChatState;
 target: {packId: string; name: string} | null;
 onSaved: (pack: string) => Promise<void>;
};

export function StickerAiPanel({state, target, onSaved}: Props) {
 const [name, setName] = useState('');
 const [prompt, setPrompt] = useState('');
 const [references, setReferences] = useState<string[]>([]);
 const [turns, setTurns] = useState<Turn[]>([]);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const textarea = useRef<HTMLTextAreaElement>(null);
 const picker = useRef<HTMLInputElement>(null);
 const history = useRef<HTMLDivElement>(null);
 const followLatest = useRef(true);
 const alive = useRef(false);
 useEffect(() => {
  alive.current = true;
  return () => {
   alive.current = false;
  };
 }, []);

 const last = turns.at(-1);
 useEffect(() => {
  if (history.current && followLatest.current) history.current.scrollTop = history.current.scrollHeight;
 }, [last?.draft.id, last?.draft.status]);
 const pending = last?.draft.status === 'queued' || last?.draft.status === 'running' ? last.draft.id : null;
 const blocked = busy || !!pending;
 const nameToUse = target?.name || name.trim();
 const canSend = !blocked && !!prompt.trim() && !!nameToUse;
 function update(id: string, patch: StickerDraft) {
  setTurns(items => items.map(item => (item.draft.id === id ? {...item, draft: {...item.draft, ...patch}} : item)));
 }
 useEffect(() => {
  if (!pending) return;
  let active = true;
  let timer: ReturnType<typeof setTimeout>;
  const until = Date.now() + 185000;
  async function poll() {
   if (!pending) return;
   try {
    const draft = await stickerService.getDraft(pending);
    if (!active) return;
    update(pending, draft);
    if (draft.status !== 'queued' && draft.status !== 'running') return;
   } catch (reason) {
    if (!active) return;
    if (Date.now() >= until || (reason instanceof Error && reason.message === 'STICKER_DRAFT_NOT_FOUND')) {
     update(pending, {id: pending, status: 'failed'});
     setError(message(reason));
     return;
    }
   }
   timer = setTimeout(poll, 1800);
  }
  timer = setTimeout(poll, 1000);
  return () => {
   active = false;
   clearTimeout(timer);
  };
 }, [pending]);

 async function attach(files: File[]) {
  if (blocked || !files.length) return;
  if (files.length + references.length > 3) {
   setError('Можно приложить до трёх референсов.');
   return;
  }
  setError('');
  setBusy(true);
  try {
   const images = await Promise.all(files.map(prepareReference));
   if (alive.current) setReferences(items => [...items, ...images]);
  } catch (reason) {
   if (alive.current) setError(message(reason));
  } finally {
   if (alive.current) setBusy(false);
  }
 }

 function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
  const files = Array.from(event.clipboardData.files).filter(file => imageTypes.includes(file.type));
  if (!files.length) return;
  event.preventDefault();
  void attach(files);
 }

 async function submit(event: FormEvent) {
  event.preventDefault();
  if (!canSend) return;
  setError('');
  setBusy(true);
  try {
   const draft = await stickerService.createDraft({
    ...(target ? {packId: target.packId} : {name: nameToUse}),
    prompt: prompt.trim(),
    references,
    ...(last?.draft.status === 'ready' && last.name === nameToUse ? {previous: last.draft.id} : {})
   });
   if (!alive.current) return;
   followLatest.current = true;
   setTurns(items => [...items.slice(-7), {prompt: prompt.trim(), name: nameToUse, draft}]);
   setPrompt('');
   setReferences([]);
  } catch (reason) {
   if (alive.current) setError(message(reason));
  } finally {
   if (alive.current) setBusy(false);
  }
 }

 async function apply(turn: Turn) {
  setError('');
  setBusy(true);
  try {
   const result = await stickerService.applyDraft(turn.draft.id);
   if (!alive.current) return;
   update(turn.draft.id, result);
   await onSaved(turn.name);
  } catch (reason) {
   if (alive.current) setError(message(reason));
  } finally {
   if (alive.current) setBusy(false);
  }
 }

 return (
  <div className="grid gap-3">
   {!target && (
    <SettingsField
     label="Название набора"
     control={
      <Input
       aria-label="Название набора"
       value={name}
       maxLength={60}
       disabled={blocked}
       onChange={event => setName(event.target.value)}
      />
     }
    />
   )}
   {turns.length > 0 && (
    <div
     ref={history}
     onScroll={event => {
      const area = event.currentTarget;
      followLatest.current = area.scrollHeight - area.clientHeight - area.scrollTop < 32;
     }}
     role="log"
     aria-label="Диалог со стикерным агентом"
     tabIndex={0}
     className="grid max-h-[360px] gap-3 overflow-auto rounded-lg p-1"
    >
     {turns.map(turn => (
      <div key={turn.draft.id} className="grid min-w-0 gap-2">
       <p className="bg-muted max-w-[88%] justify-self-end rounded-xl px-3 py-2 wrap-anywhere whitespace-pre-wrap">
        {turn.prompt}
       </p>
       <div className="border-border grid min-w-0 gap-2 rounded-xl border p-3">
        {turn.draft.text && <p className="wrap-anywhere whitespace-pre-wrap">{turn.draft.text}</p>}
        {turn.draft.status !== 'ready' && (
         <p className="text-muted-foreground text-xs">{statusText[turn.draft.status]}</p>
        )}
        {!!turn.draft.images?.length && (
         <div className="flex flex-wrap gap-2">
          {turn.draft.images.map((image, index) => (
           <img
            key={index}
            src={image}
            alt={`Стикер ${index + 1}`}
            className="bg-muted size-24 rounded-md object-contain"
           />
          ))}
         </div>
        )}
        {turn.draft.status === 'ready' && !!turn.draft.images?.length && (
         <Button
          type="button"
          className="justify-self-start"
          size="sm"
          disabled={blocked}
          onClick={() => void apply(turn)}
         >
          {target ? 'Добавить в набор' : 'Создать набор'}
         </Button>
        )}
       </div>
      </div>
     ))}
    </div>
   )}
   <input
    ref={picker}
    type="file"
    accept={imageTypes.join(',')}
    multiple
    hidden
    onChange={event => {
     void attach(Array.from(event.target.files ?? []));
     event.target.value = '';
    }}
   />
   <AssistantComposer
    promptOnly
    state={state}
    channel=""
    draft={prompt}
    setDraft={setPrompt}
    onSubmit={submit}
    onSearch={() => {}}
    disabled={blocked}
    sendDisabled={!canSend}
    hasAttachment={references.length > 0}
    placeholder={target ? 'Что изменить в персонаже или стиле?' : 'Опишите стикеры или приложите референс'}
    textareaRef={textarea}
    onPaste={paste}
    leadingActions={
     <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={blocked || references.length === 3}
      aria-label="Приложить изображения"
      onClick={() => picker.current?.click()}
     >
      <ImagePlus />
     </Button>
    }
    attachments={
     references.length > 0 && (
      <div className="flex flex-wrap gap-2 px-2 pt-2">
       {references.map((image, index) => (
        <div key={index} className="border-border relative size-16 rounded-lg border">
         <img src={image} className="size-full rounded-lg object-cover" alt={`Референс ${index + 1}`} />
         <Button
          type="button"
          variant="secondary"
          size="icon-xs"
          className="absolute top-0 right-0"
          aria-label={`Удалить референс ${index + 1}`}
          disabled={blocked}
          onClick={() => setReferences(items => items.filter((_, n) => n !== index))}
         >
          <X />
         </Button>
        </div>
       ))}
      </div>
     )
    }
    sendButton={
     <Button type="submit" size="icon-sm" disabled={!canSend} aria-label="Отправить запрос">
      <Send />
     </Button>
    }
   />
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
  </div>
 );
}
