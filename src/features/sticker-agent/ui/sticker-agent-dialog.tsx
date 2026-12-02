import {Check, CircleAlert, ImagePlus, LoaderCircle, Wrench, X} from 'lucide-react';
import {useEffect, useRef, type ClipboardEvent, type ReactNode} from 'react';
import {stickerReferenceTypes} from '@/entities/sticker';
import {Button} from '@/shared/ui/button';
import {Message, MessageContent, MessageGroup} from '@/shared/ui/message';
import {
 Trace,
 TraceCollapsible,
 TraceCollapsibleContent,
 TraceCollapsibleTrigger,
 TraceIcon,
 TraceLine,
 TraceTitle
} from '@/shared/ui/trace';
import type {StickerAgentState, StickerAgentTurn} from '@/shared/types';
import {useStickerAgent} from '../model/use-sticker-agent';
import {useStickerAgentSeen} from '../model/use-sticker-agent-notifications';

type ComposerProps = {
 draft: string;
 setDraft: (draft: string) => void;
 disabled: boolean;
 send: () => void;
 onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
 leadingActions: ReactNode;
 attachments: ReactNode;
 hasAttachment: boolean;
};

function Turn({turn, children}: {turn: StickerAgentTurn; children?: ReactNode}) {
 return (
  <>
   <Message align="end">
    <MessageContent>
     <p data-slot="sticker-agent-prompt" className="bg-muted max-w-[85%] rounded-xl px-3 py-2 whitespace-pre-wrap">
      {turn.prompt}
     </p>
    </MessageContent>
   </Message>
   {(turn.reply || children) && (
    <Message>
     <MessageContent className="rounded-xl border px-3 py-2">
      {children}
      {turn.reply && <p className="whitespace-pre-wrap">{turn.reply}</p>}
     </MessageContent>
    </Message>
   )}
  </>
 );
}

const activeAction: Record<string, string> = {
 tool_search: 'Ищу инструменты',
 'tool_call · read_sticker_pack': 'Ищу референсы в паке',
 'tool_call · inspect_stickers': 'Просматриваю референсы',
 'tool_call · draft_stickers': 'Готовлю варианты',
 'Генерация изображения': 'Генерирую вариант'
};

function Activity({steps, running}: {steps: StickerAgentState['steps']; running: boolean}) {
 if (!steps.length && !running) return null;
 const active = [...steps].reverse().find(step => step.status === 'running');
 return (
  <Trace>
   <TraceCollapsible>
    <TraceCollapsibleTrigger>
     <TraceLine status={running ? 'running' : undefined}>
      <TraceIcon>{running ? <LoaderCircle /> : <Wrench />}</TraceIcon>
      <TraceTitle>
       {running ? activeAction[active?.name ?? ''] || active?.name || 'Подготовка ответа' : 'Действия агента'}
      </TraceTitle>
     </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="mt-1 grid gap-1">
     {steps
      .filter(
       (step, index) => step.status !== 'running' || !steps.slice(index + 1).some(next => next.name === step.name)
      )
      .map((step, index) => (
       <TraceLine
        key={index}
        status={running && step.status === 'running' ? 'running' : step.status === 'error' ? 'error' : undefined}
       >
        <TraceIcon>
         {step.status === 'done' ? <Check /> : step.status === 'error' ? <CircleAlert /> : <LoaderCircle />}
        </TraceIcon>
        <TraceTitle>{step.name}</TraceTitle>
       </TraceLine>
      ))}
    </TraceCollapsibleContent>
   </TraceCollapsible>
  </Trace>
 );
}

export function StickerAgentDialog({
 packId,
 revision,
 composer
}: {
 packId: string;
 revision?: string;
 composer: (props: ComposerProps) => ReactNode;
}) {
 const {thread, draft, setDraft, disabled, busy, error, send, confirm, references, attach, removeReference} =
  useStickerAgent(packId, revision);
 useStickerAgentSeen(
  packId,
  thread && thread.status !== 'running' && thread.status !== 'saved' ? thread.id : undefined
 );
 const log = useRef<HTMLDivElement>(null);
 const picker = useRef<HTMLInputElement>(null);
 useEffect(() => {
  if (log.current) log.current.scrollTop = log.current.scrollHeight;
 }, [thread?.id, thread?.status]);

 return (
  <section aria-label="Диалог со стикер-агентом" className="grid min-w-0 gap-3">
   <div ref={log} className="max-h-[min(48vh,420px)] min-h-0 overflow-y-auto" role="log" aria-label="История диалога">
    <MessageGroup>
     {thread?.history.map(turn => (
      <Turn key={turn.id} turn={turn}>
       {turn.steps && <Activity steps={turn.steps} running={false} />}
      </Turn>
     ))}
     {thread && (
      <Turn turn={thread}>
       <Activity steps={thread.steps} running={thread.status === 'running'} />
       {thread.drafts && thread.status === 'review' && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,128px),1fr))] gap-2">
         {thread.drafts.map((item, index) => (
          <li key={index} className="grid content-start gap-1 rounded-lg border p-2 text-center">
           <img src={item.image} alt={item.name} className="aspect-square w-full object-contain" />
           <strong className="wrap-anywhere">{item.name}</strong>
           <span className="text-muted-foreground text-xs wrap-anywhere">{item.keywords.join(', ')}</span>
           {item.targetName && (
            <span className="text-muted-foreground text-xs wrap-anywhere">Правка «{item.targetName}»</span>
           )}
          </li>
         ))}
        </ul>
       )}
       {thread.results && (
        <ul aria-label="Результат сохранения">
         {thread.results.map(({name, error}, index) => (
          <li key={index} className={error ? 'text-destructive' : undefined}>
           {name} · {error || 'Сохранено'}
          </li>
         ))}
        </ul>
       )}
      </Turn>
     )}
    </MessageGroup>
   </div>
   {thread?.status === 'review' && (
    <Button size="sm" className="justify-self-start" disabled={busy} onClick={() => void confirm()}>
     Сохранить варианты
    </Button>
   )}
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
   <input
    ref={picker}
    type="file"
    accept={stickerReferenceTypes.join(',')}
    multiple
    hidden
    onChange={event => {
     void attach(Array.from(event.target.files ?? []));
     event.target.value = '';
    }}
   />
   {composer({
    draft,
    setDraft,
    disabled,
    send: () => void send(),
    hasAttachment: references.length > 0,
    onPaste: event => {
     const files = Array.from(event.clipboardData.files);
     if (!files.length) return;
     event.preventDefault();
     if (!disabled) void attach(files);
    },
    leadingActions: (
     <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={disabled || references.length === 3}
      aria-label="Приложить изображения"
      onClick={() => picker.current?.click()}
     >
      <ImagePlus />
     </Button>
    ),
    attachments: references.length > 0 && (
     <div className="flex flex-wrap gap-2 px-2 pt-2">
      {references.map((image, index) => (
       <div key={index} className="relative size-16 rounded-lg border">
        <img src={image} alt={'Референс ' + (index + 1)} className="size-full rounded-lg object-cover" />
        <Button
         type="button"
         variant="secondary"
         size="icon-xs"
         className="absolute top-0 right-0"
         aria-label={'Удалить референс ' + (index + 1)}
         disabled={disabled}
         onClick={() => removeReference(index)}
        >
         <X />
        </Button>
       </div>
      ))}
     </div>
    )
   })}
  </section>
 );
}
