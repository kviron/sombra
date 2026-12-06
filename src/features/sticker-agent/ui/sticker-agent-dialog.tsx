import {
 stickerService,
 stickerReferenceDragType,
 useStickerReferenceSelection,
 directStickerPrompt,
 setPackStickerDrafts,
 StickerConfirmationDialog,
 type PackStickerDraft
} from '@/entities/sticker';
import {
 AssistantRuntimeProvider,
 MessageNotSentError,
 MessagePrimitive,
 ThreadPrimitive,
 useExternalStoreRuntime
} from '@assistant-ui/react';
import {ImagePlus, Sparkles, Trash2} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {ApprovalCard} from './elements/approval-card';
import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Button} from '@/shared/ui/button';
import {AttachmentDropZone} from '@/shared/ui/attachment-drop-zone';
import {ConversationMapAui} from './elements/conversation-map.aui';
import {ErrorState} from './elements/error-state';
import {StickerAgentActivity} from './sticker-agent-activity';
import {
 stickerAttachmentAdapter,
 stickerAttachmentType,
 stickerAttachmentMime,
 stickerObjectLimit,
 stickerObjectLimitMessage,
 stickerReferenceLimit,
 stickerReferenceLimitMessage,
 stickerThreadMessages,
 type StickerAssistantData
} from '../model/sticker-agent-runtime';
import {useStickerAgent} from '../model/use-sticker-agent';
import {useStickerAgentChats} from '../model/use-sticker-agent-chats';
import {useStickerAgentSeen} from '../model/use-sticker-agent-notifications';
import {SentStickerReferences, StickerAgentComposer} from './sticker-agent-composer';
import {Input} from '@/shared/ui/input';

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

function AssistantMessage({data, running}: {data: StickerAssistantData | undefined; running: boolean}) {
 return (
  <MessagePrimitive.Root
   data-slot="sticker-agent-assistant"
   className="text-foreground grid min-w-0 justify-items-start gap-2 py-1"
  >
   <StickerAgentActivity
    steps={data?.steps}
    status={data?.activityStatus ?? (running ? 'running' : undefined)}
    progress={data?.seriesProgress}
   />
   {data?.error ? (
    <ErrorState title="Генерация не завершилась" detail={data.error} className="max-w-md" />
   ) : (
    <MessagePrimitive.Parts components={textParts} />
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
 directEnabled,
 stickerMetadataEnabled,
 owner,
 packName,
 onPackStarted,
 header
}: {
 packId?: string;
 chatId?: string;
 revision?: string;
 onSent: () => Promise<void>;
 transition: boolean;
 canStop: boolean;
 directEnabled: boolean;
 stickerMetadataEnabled: boolean;
 owner: string;
 packName?: string;
 onPackStarted?: (id: string) => void;
 header: ReactNode;
}) {
 const {thread, busy, error, setError, send, approve, cancel} = useStickerAgent(packId, chatId, revision);
 const running = thread?.status === 'running';
 const loading = !!packId && thread === undefined;
 const [dismissedProposal, setDismissedProposal] = useState<string>();
 const proposal = thread?.proposedPrompt;
 const referenceRequest = useStickerReferenceSelection(state => state.request);
 const attaching = useRef(false);
 const composerCount = useRef<() => number>(() => 0);
 const attachments = useMemo(() => stickerAttachmentAdapter(() => composerCount.current(), setError), [setError]);
 const messages = useMemo(() => stickerThreadMessages(thread), [thread]);
 const runtime = useExternalStoreRuntime({
  messages,
  convertMessage: toMessage,
  isRunning: running,
  isLoading: loading,
  isDisabled: loading || transition,
  isSendDisabled: busy || running || (!packId && !packName?.trim()),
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
   const stickerIds = (message.attachments ?? [])
    .filter(attachment => attachment.type === stickerAttachmentType)
    .map(attachment => attachment.id);
   if (references.length > stickerReferenceLimit || stickerIds.length > stickerObjectLimit) {
    setError(references.length > stickerReferenceLimit ? stickerReferenceLimitMessage : stickerObjectLimitMessage);
    throw new MessageNotSentError();
   }
   if (direct !== undefined && stickerIds.length) {
    setError('Для работы с прикреплёнными стикерами отправьте обычный запрос, без /direct.');
    throw new MessageNotSentError();
   }
   const target = await send(prompt, references, stickerIds, packName);
   if (!packId) onPackStarted?.(target);
   void onSent();
  }
 });
 composerCount.current = () =>
  runtime.thread.composer.getState().attachments.filter(attachment => attachment.type !== stickerAttachmentType).length;
 const attachStickers = useCallback(
  async (ids: string[]) => {
   if (attaching.current || busy || running || loading || transition) {
    setError('Дождитесь завершения текущего действия.');
    return;
   }
   const attached = runtime.thread.composer.getState().attachments;
   const pendingIds = [...new Set(ids)].filter(id => !attached.some(attachment => attachment.id === id));
   const limit = stickerMetadataEnabled ? stickerObjectLimit : stickerReferenceLimit;
   const count = stickerMetadataEnabled
    ? attached.filter(attachment => attachment.type === stickerAttachmentType).length
    : composerCount.current();
   if (pendingIds.length + count > limit) {
    setError(stickerMetadataEnabled ? stickerObjectLimitMessage : stickerReferenceLimitMessage);
    return;
   }
   attaching.current = true;
   setError('');
   try {
    for (const id of pendingIds) {
     if (!runtime.thread.composer.getState().attachments.some(attachment => attachment.id === id)) {
      if (stickerMetadataEnabled) {
       await runtime.thread.composer.addAttachment({
        id,
        type: stickerAttachmentType,
        name: 'Стикер из набора',
        contentType: stickerAttachmentMime,
        content: []
       });
      } else {
       const {image} = await stickerService.image({sticker: id});
       const match = /^data:image\/(png|webp|jpeg);base64,(.+)$/.exec(image);
       if (!match) throw new Error('Не удалось прочитать изображение стикера.');
       const [, format, encoded] = match;
       const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
       await runtime.thread.composer.addAttachment(new File([bytes], `Стикер.${format}`, {type: `image/${format}`}));
      }
     }
    }
   } catch (reason) {
    setError(reason instanceof Error ? reason.message : 'Не удалось прикрепить стикеры.');
   } finally {
    attaching.current = false;
   }
  },
  [busy, loading, running, runtime, setError, stickerMetadataEnabled, transition]
 );

 useEffect(() => {
  if (!referenceRequest || referenceRequest.packId !== packId || loading || transition) return;
  useStickerReferenceSelection.setState({request: undefined});
  void attachStickers(referenceRequest.ids);
 }, [attachStickers, loading, packId, referenceRequest, transition]);

 useEffect(() => {
  if (!packId || thread === undefined) return;
  const pending = thread
   ? [...(thread.draftQueue ?? []), thread].flatMap(turn => {
      if (turn.status !== 'running' && turn.status !== 'review') return [];
      const location = {turnId: turn.id, chatId: turn.chatId ?? chatId};
      const drafts: PackStickerDraft[] = (turn.drafts ?? []).flatMap((draft, index) =>
       !draft || turn.savedDrafts?.includes(index)
        ? []
        : [{...draft, ...location, index, locked: turn.status === 'running'}]
      );
      if (turn.generatingDraft) {
       drafts.push({
        ...turn.generatingDraft,
        ...location,
        index: turn.drafts?.length ?? 0,
        image: '',
        keywords: [],
        locked: true
       });
      }
      return drafts;
     })
   : [];
  setPackStickerDrafts(owner, packId, pending);
 }, [owner, packId, chatId, thread]);

 useStickerAgentSeen(
  packId ?? '',
  chatId,
  thread && ['review', 'answer', 'error'].includes(thread.status) ? thread.id : undefined
 );

 return (
  <AssistantRuntimeProvider runtime={runtime}>
   <AttachmentDropZone
    channel={packId ?? 'new-sticker-pack'}
    disabled={running || busy || loading || transition}
    className="flex min-h-0 min-w-0 flex-1 flex-col"
    label="Перетащите изображения сюда"
    details="До восьми PNG, JPEG или WebP"
    onFiles={files => {
     if (composerCount.current() + files.length > stickerReferenceLimit) {
      setError(stickerReferenceLimitMessage);
      return;
     }
     void Promise.allSettled(files.map(file => runtime.thread.composer.addAttachment(file)));
    }}
   >
    <ThreadPrimitive.Root
     onDragOver={event => {
      if (event.dataTransfer.types.includes(stickerReferenceDragType)) event.preventDefault();
     }}
     onDrop={event => {
      const payload = event.dataTransfer.getData(stickerReferenceDragType);
      if (!payload) return;
      event.preventDefault();
      try {
       const {packId: source, ids} = JSON.parse(payload);
       if (source === packId && Array.isArray(ids) && ids.every(id => typeof id === 'string')) {
        void attachStickers([...new Set<string>(ids)]);
       }
      } catch {
       setError('Не удалось прочитать выделение.');
      }
     }}
     className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
    >
     {header}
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
   </AttachmentDropZone>
  </AssistantRuntimeProvider>
 );
}

const toMessage = (message: ReturnType<typeof stickerThreadMessages>[number]) => message;

export function StickerAgentDialog({
 packId,
 revision,
 owner,
 onPackStarted,
 chatsEnabled = true,
 stickerMetadataEnabled = false,
 directEnabled = false
}: {
 packId?: string;
 revision?: string;
 owner: string;
 onPackStarted?: (id: string) => void;
 chatsEnabled?: boolean;
 directEnabled?: boolean;
 stickerMetadataEnabled?: boolean;
}) {
 const [name, setName] = useState('');
 const [clearOpen, setClearOpen] = useState(false);
 const clearTrigger = useRef<HTMLButtonElement>(null);
 const {loaded, selected, reset, busy, error, clear, refresh} = useStickerAgentChats(
  packId ?? '',
  revision,
  !!packId && chatsEnabled
 );
 const selectedId = selected?.id;
 const chatId = selectedId === 'default' ? undefined : selectedId;
 return (
  <section
   aria-label="Диалог со стикер-агентом"
   className="sticker-agent-thread @container flex size-full min-h-0 min-w-0 flex-col gap-2"
  >
   {error && !clearOpen && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
   {clearOpen && (
    <StickerConfirmationDialog
     title="Очистить чат?"
     description="История сообщений будет удалена. Черновики останутся в наборе."
     label="Очистить"
     destructive
     busy={busy}
     error={error}
     onConfirm={() =>
      void clear().then(ok => {
       if (ok) setClearOpen(false);
      })
     }
     onClose={() => setClearOpen(false)}
     restoreFocus={() => clearTrigger.current?.focus({preventScroll: true})}
    />
   )}
   <StickerSession
    key={`${selectedId ?? 'default'}:${reset}`}
    header={
     !packId ? (
      <Input
       aria-label="Название набора"
       placeholder="Название набора"
       value={name}
       maxLength={60}
       onChange={event => setName(event.target.value)}
      />
     ) : (
      chatsEnabled && (
       <div className="flex shrink-0 items-center justify-end border-b pb-2">
        <Button
         ref={clearTrigger}
         type="button"
         variant="ghost"
         size="sm"
         disabled={busy || !selected}
         onClick={() => setClearOpen(true)}
        >
         <Trash2 data-icon="inline-start" /> Очистить чат
        </Button>
       </div>
      )
     )
    }
    packId={packId}
    chatId={chatId}
    revision={revision}
    owner={owner}
    packName={packId ? undefined : name.trim()}
    onPackStarted={onPackStarted}
    transition={busy || (!!packId && chatsEnabled && !loaded)}
    canStop={chatsEnabled}
    stickerMetadataEnabled={stickerMetadataEnabled}
    directEnabled={directEnabled}
    onSent={refresh}
   />
  </section>
 );
}
