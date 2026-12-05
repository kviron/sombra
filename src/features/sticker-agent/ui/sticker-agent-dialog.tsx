import {directStickerPrompt} from '@/entities/sticker';
import {
 AssistantRuntimeProvider,
 MessageNotSentError,
 MessagePrimitive,
 ThreadPrimitive,
 useExternalStoreRuntime
} from '@assistant-ui/react';
import {Check, ImagePlus, Sparkles} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {ApprovalCard} from './elements/approval-card';
import {useMemo, useRef, useState} from 'react';
import {Button} from '@/shared/ui/button';
import {ConversationMapAui} from './elements/conversation-map.aui';
import {ErrorState} from './elements/error-state';
import {ImageGallery} from './elements/image-gallery';
import {StickerAgentActivity} from './sticker-agent-activity';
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
 running,
 busy,
 onConfirm
}: {
 data: StickerAssistantData | undefined;
 running: boolean;
 busy: boolean;
 onConfirm: (index: number) => void;
}) {
 return (
  <MessagePrimitive.Root
   data-slot="sticker-agent-assistant"
   className="text-foreground grid min-w-0 justify-items-start gap-2 py-1"
  >
   <StickerAgentActivity steps={data?.steps} status={data?.activityStatus ?? (running ? 'running' : undefined)} />
   {data?.error ? (
    <ErrorState title="Генерация не завершилась" detail={data.error} className="max-w-md" />
   ) : (
    <MessagePrimitive.Parts components={textParts} />
   )}
   {!!data?.drafts?.length && (
    <ImageGallery
     images={data.drafts.map((item, index) => ({
      id: String(index),
      src: item.image,
      alt: item.name,
      caption: item.name
     }))}
     maxVisible={data.drafts.length}
     className="max-w-none"
     renderCardFooter={({id, alt}) => {
      const index = Number(id);
      const saved = data.savedDrafts?.includes(index) ?? false;
      return (
       <div className="grid gap-2 p-2.5">
        <span className="font-medium wrap-anywhere">{alt}</span>
        <Button
         type="button"
         variant={saved ? 'ghost' : 'default'}
         size="sm"
         disabled={busy || saved || data.status !== 'review'}
         onClick={() => onConfirm(index)}
        >
         {saved ? (
          <>
           <Check data-icon="inline-start" />
           Сохранено
          </>
         ) : (
          'Сохранить'
         )}
        </Button>
       </div>
      );
     }}
    />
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
 canStop,
 directEnabled
}: {
 packId: string;
 chatId?: string;
 revision?: string;
 onSent: () => Promise<void>;
 transition: boolean;
 canStop: boolean;
 directEnabled: boolean;
}) {
 const {thread, busy, error, setError, send, confirm, approve, cancel} = useStickerAgent(packId, chatId, revision);
 const running = thread?.status === 'running';
 const loading = thread === undefined;
 const [dismissedProposal, setDismissedProposal] = useState<string>();
 const proposal = thread?.proposedPrompt;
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
   const direct = directStickerPrompt(prompt);
   if (direct !== undefined && (!directEnabled || !direct)) {
    setError(directEnabled ? 'Напишите описание после /direct.' : 'Команда /direct недоступна на этом сервере.');
    throw new MessageNotSentError();
   }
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
     className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 @lg:px-10"
     role="log"
     aria-label="История диалога"
    >
     <ConversationMapAui className="hidden -translate-x-8 @lg:block" />
     <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 py-2 text-sm">
      {!loading && (
       <ThreadPrimitive.Empty>
        <div className="text-muted-foreground my-auto grid justify-items-center gap-3 px-3 py-10 text-center">
         <span className="bg-primary/10 text-primary grid size-10 place-items-center rounded-xl">
          <ImagePlus className="size-5" aria-hidden />
         </span>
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
          running={message.status?.type === 'running'}
          busy={busy || transition}
          onConfirm={index => void confirm(index)}
         />
        )
       }
      </ThreadPrimitive.Messages>
     </div>
    </ThreadPrimitive.Viewport>
    {proposal && thread && (
     <Dialog.Root
      open={dismissedProposal !== thread.id}
      onOpenChange={open => {
       if (!open && !busy) setDismissedProposal(thread.id);
      }}
     >
      <Dialog.Portal>
       <DialogBackdrop />
       <DialogSurface
        className="border-border fixed inset-0 z-[111] m-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] overflow-auto rounded-2xl border p-3 shadow-xl"
        aria-describedby={undefined}
       >
        <Dialog.Title className="sr-only">Подтвердить новый промпт</Dialog.Title>
        <ApprovalCard
         state={busy ? 'running' : 'request'}
         title="Сгенерировать изменённый вариант?"
         subtitle="Первый запрос отклонил фильтр генерации."
         description={proposal}
         icon={<Sparkles />}
         allowOnceLabel="Сгенерировать"
         denyLabel="Позже"
         statusLabel="Запускаю генерацию…"
         className="max-w-none [&_p]:wrap-anywhere"
         onAllowOnce={() => {
          void approve().then(ok => {
           if (ok) void onSent();
          });
         }}
         onDeny={() => setDismissedProposal(thread.id)}
        />
        {error && <ErrorState title="Не удалось запустить генерацию" detail={error} className="mt-2 max-w-none" />}
       </DialogSurface>
      </Dialog.Portal>
     </Dialog.Root>
    )}
    <div className="mx-auto w-full max-w-3xl shrink-0">
     {error && (!proposal || dismissedProposal === thread?.id) && (
      <ErrorState title="Не удалось выполнить действие" detail={error} className="mb-2 max-w-none" />
     )}
     {proposal && dismissedProposal === thread?.id && (
      <Button variant="outline" size="sm" className="mb-2" onClick={() => setDismissedProposal(undefined)}>
       Посмотреть изменённый промпт
      </Button>
     )}
     <StickerAgentComposer
      running={running}
      canStop={canStop}
      busy={busy || transition || loading}
      directEnabled={directEnabled}
     />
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
 chatsEnabled = true,
 directEnabled = false
}: {
 packId: string;
 revision?: string;
 initialChatId?: string;
 chatsEnabled?: boolean;
 directEnabled?: boolean;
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
   className="sticker-agent-thread @container flex size-full min-h-0 min-w-0 flex-col gap-2"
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
    directEnabled={directEnabled}
    onSent={refresh}
   />
  </section>
 );
}
