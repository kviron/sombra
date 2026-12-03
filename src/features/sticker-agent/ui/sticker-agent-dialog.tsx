import {
 AssistantRuntimeProvider,
 MessageNotSentError,
 MessagePrimitive,
 ThreadPrimitive,
 useExternalStoreRuntime
} from '@assistant-ui/react';
import {Check, CircleAlert, LoaderCircle, Wrench} from 'lucide-react';
import {useMemo, useRef} from 'react';
import {Button} from '@/shared/ui/button';
import {
 Trace,
 TraceCollapsible,
 TraceCollapsibleContent,
 TraceCollapsibleTrigger,
 TraceIcon,
 TraceLine,
 TraceTitle
} from '@/shared/ui/trace';
import type {StickerAgentState} from '@/shared/types';
import {
 stickerAttachmentAdapter,
 stickerThreadMessages,
 type StickerAssistantData
} from '../model/sticker-agent-runtime';
import {useStickerAgent} from '../model/use-sticker-agent';
import {useStickerAgentChats} from '../model/use-sticker-agent-chats';
import {useStickerAgentSeen} from '../model/use-sticker-agent-notifications';
import {SentStickerReferences, StickerAgentComposer} from './sticker-agent-composer';
import {StickerChatPicker} from './sticker-chat-picker';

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

const textParts = {Text: ({text}: {text: string}) => <p className="wrap-anywhere whitespace-pre-wrap">{text}</p>};

function UserMessage() {
 return (
  <MessagePrimitive.Root className="flex flex-col items-end gap-2" data-slot="sticker-agent-user">
   <SentStickerReferences />
   <div data-slot="sticker-agent-prompt" className="bg-muted text-foreground max-w-[85%] rounded-2xl px-3 py-2">
    <MessagePrimitive.Parts components={textParts} />
   </div>
  </MessagePrimitive.Root>
 );
}

function AssistantMessage({
 data,
 busy,
 onConfirm
}: {
 data: StickerAssistantData | undefined;
 busy: boolean;
 onConfirm: () => void;
}) {
 return (
  <MessagePrimitive.Root
   data-slot="sticker-agent-assistant"
   className="text-foreground grid min-w-0 justify-items-start gap-2 py-1"
  >
   {data && <Activity steps={data.steps} running={data.status === 'running'} />}
   <MessagePrimitive.Parts components={textParts} />
   {data?.status === 'review' && !!data.drafts?.length && (
    <>
     <ul className="grid w-full grid-cols-[repeat(auto-fill,minmax(min(100%,128px),1fr))] gap-2">
      {data.drafts.map((item, index) => (
       <li key={index} className="border-border grid content-start gap-1 rounded-lg border p-2 text-center">
        <img src={item.image} alt={item.name} className="aspect-square w-full object-contain" />
        <strong className="wrap-anywhere">{item.name}</strong>
        <span className="text-muted-foreground text-xs wrap-anywhere">{item.keywords.join(', ')}</span>
        {item.targetName && (
         <span className="text-muted-foreground text-xs wrap-anywhere">Правка «{item.targetName}»</span>
        )}
       </li>
      ))}
     </ul>
     <Button type="button" size="sm" disabled={busy} onClick={onConfirm}>
      Сохранить варианты
     </Button>
    </>
   )}
   {data?.results && (
    <ul aria-label="Результат сохранения">
     {data.results.map(({name, error}, index) => (
      <li key={index} className={error ? 'text-destructive' : undefined}>
       {name} · {error || 'Сохранено'}
      </li>
     ))}
    </ul>
   )}
  </MessagePrimitive.Root>
 );
}

function StickerSession({
 packId,
 chatId,
 revision,
 onSent,
 transition,
 canStop
}: {
 packId: string;
 chatId?: string;
 revision?: string;
 onSent: () => Promise<void>;
 transition: boolean;
 canStop: boolean;
}) {
 const {thread, busy, error, setError, send, confirm, cancel} = useStickerAgent(packId, chatId, revision);
 const running = thread?.status === 'running';
 const loading = thread === undefined;
 const composerCount = useRef<() => number>(() => 0);
 const attachments = useMemo(() => stickerAttachmentAdapter(() => composerCount.current(), setError), [setError]);
 const messages = useMemo(() => stickerThreadMessages(thread), [thread]);
 const runtime = useExternalStoreRuntime({
  messages,
  convertMessage: toMessage,
  isRunning: running,
  isLoading: loading,
  isDisabled: loading || transition,
  isSendDisabled: busy || running,
  adapters: {attachments},
  onCancel: canStop ? cancel : undefined,
  onNew: async message => {
   const prompt = message.content
    .flatMap(part => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim();
   const references = (message.attachments ?? []).flatMap(attachment =>
    attachment.content.flatMap(part => (part.type === 'image' ? [part.image] : []))
   );
   if (references.length > 3) {
    setError('Можно приложить до трёх референсов.');
    throw new MessageNotSentError();
   }
   await send(prompt, references);
   void onSent();
  }
 });
 composerCount.current = () => runtime.thread.composer.getState().attachments.length;

 useStickerAgentSeen(
  packId,
  chatId,
  thread && ['review', 'answer', 'error'].includes(thread.status) ? thread.id : undefined
 );

 return (
  <AssistantRuntimeProvider runtime={runtime}>
   <ThreadPrimitive.Root className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
    <ThreadPrimitive.Viewport
     className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1"
     role="log"
     aria-label="История диалога"
    >
     <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 py-2 text-sm">
      {!loading && (
       <ThreadPrimitive.Empty>
        <div className="text-muted-foreground my-auto px-3 py-10 text-center">
         Опиши новый стикер или приложи референс.
        </div>
       </ThreadPrimitive.Empty>
      )}
      <ThreadPrimitive.Messages>
       {({message}) =>
        message.role === 'user' ? (
         <UserMessage />
        ) : (
         <AssistantMessage
          data={message.metadata.custom as StickerAssistantData | undefined}
          busy={busy || transition}
          onConfirm={() => void confirm()}
         />
        )
       }
      </ThreadPrimitive.Messages>
     </div>
    </ThreadPrimitive.Viewport>
    <div className="mx-auto w-full max-w-3xl shrink-0">
     {error && (
      <p role="alert" className="text-destructive px-1 pb-1 text-sm">
       {error}
      </p>
     )}
     <StickerAgentComposer running={running} canStop={canStop} busy={busy || transition || loading} />
    </div>
   </ThreadPrimitive.Root>
  </AssistantRuntimeProvider>
 );
}

const toMessage = (message: ReturnType<typeof stickerThreadMessages>[number]) => message;

export function StickerAgentDialog({
 packId,
 revision,
 initialChatId,
 chatsEnabled = true
}: {
 packId: string;
 revision?: string;
 initialChatId?: string;
 chatsEnabled?: boolean;
}) {
 const {chats, selected, select, reset, busy, error, change, refresh} = useStickerAgentChats(
  packId,
  revision,
  chatsEnabled,
  initialChatId
 );
 const selectedId = selected?.id;
 const chatId = selectedId === 'default' ? undefined : selectedId;
 return (
  <section
   aria-label="Диалог со стикер-агентом"
   className="sticker-agent-thread flex size-full min-h-0 min-w-0 flex-col gap-2"
  >
   {chatsEnabled && (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b pb-2">
     <StickerChatPicker
      chats={chats}
      selected={selected}
      busy={busy}
      error={error}
      onSelect={select}
      onChange={change}
     />
     {error && (
      <p role="alert" className="text-destructive text-sm">
       {error}
      </p>
     )}
    </div>
   )}
   <StickerSession
    key={`${selectedId ?? 'default'}:${reset}`}
    packId={packId}
    chatId={chatId}
    revision={revision}
    transition={busy || (chatsEnabled && !chats)}
    canStop={chatsEnabled}
    onSent={refresh}
   />
  </section>
 );
}
