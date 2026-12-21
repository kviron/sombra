import {TooltipLabel} from '@/shared/ui/tooltip';
import {Button} from '@/shared/ui/button';
import {type CSSProperties, type ReactNode, useRef, useState} from 'react';
import {Download, FileWarning, ImageOff, RotateCw} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {type MessageAttachmentMetadata} from '@/shared/types';
import {attachmentAlbumRows} from '../model/attachment-album';
import {type AttachmentActionId, attachmentMenuItems, cacheNote} from '../model/message-attachment-rules';
import {useMessageAttachment} from '../model/use-message-attachment';
import {useAttachmentAudio} from '../model/use-attachment-audio';
import {useConversationAudio} from '../model/conversation-audio-context';
import {forgetSavedAttachment, useSavedAttachment} from '../model/saved-attachments';
import {AttachmentImageViewer} from './attachment-image-viewer';
import {AttachmentImageTransfer} from './attachment-image-transfer';
import {AttachmentContextMenu} from './attachment-context-menu';
import {
 AudioPlayer,
 FileDownload,
 FileIconDisplay,
 FileName,
 FileRoot,
 FileSize,
 fileLabel
} from '@/shared/ui/elements-media';
import {cn} from '@/shared/lib';
import {isVoiceMessage} from '@/shared/lib/voice-message';
import {SavedFileActions} from '@/shared/ui/saved-file-actions';
import './message-attachments.css';

/** Оболочка карточки: ширина, отступ, рамка и фон приходят из токенов темы. */
const attachmentShell = 'mt-2 min-w-0 max-w-full rounded-lg border border-border bg-background';
/** Картинка рисует себя сама, поэтому рамку и фон оболочки она снимает. */
const imageAttachmentShell = cn(attachmentShell, 'overflow-visible border-0 bg-transparent');
/** Audio/File — это поверхность Elements; оболочка задаёт только ширину и снимает рамку. */
const cardAttachmentShell = cn(attachmentShell, 'w-80 overflow-visible border-0 bg-transparent');
const retryImageLabel = 'Повторить загрузку изображения';
/** Кнопка скачивания аудио: появляется при наведении на плеер. */
const audioDownloadButton = cn(
 'attachment-player-download',
 'absolute top-1.5 right-1.5 z-1 flex size-[30px] min-h-[30px] cursor-pointer items-center justify-center rounded-md border-0 bg-primary p-0 text-foreground',
 'pointer-events-none opacity-0 transition-opacity duration-150 ease-[ease]',
 'group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
 'disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[2px] motion-reduce:transition-none'
);
const audioRetryButton = cn(
 'attachment-audio-retry',
 'flex-none mt-0.5 flex size-8 min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground'
);

export type MessageAttachmentProps = {
 messageId: string;
 attachment: MessageAttachmentMetadata;
 authorName?: string;
 sentAt?: number;
 pending?: boolean;
 voiceFooter?: ReactNode;
};

export function MessageAttachment(props: MessageAttachmentProps) {
 // Identity key resets only for a different file, not every history poll.
 return <AttachmentView key={props.messageId + ':' + props.attachment.id} {...props} />;
}

export function MessageAttachments({
 attachments,
 ...props
}: Omit<MessageAttachmentProps, 'attachment'> & {attachments: readonly MessageAttachmentMetadata[]}) {
 return (
  <div className="message-album" role="group" aria-label={`Вложения: ${attachments.length}`}>
   {attachmentAlbumRows(attachments).map(row =>
    row.kind === 'file' ? (
     <MessageAttachment key={row.attachment.id} attachment={row.attachment} {...props} />
    ) : (
     <div
      key={row.photos[0].attachment.id}
      className="message-album-row"
      style={{
       aspectRatio: row.ratio,
       gridTemplateColumns: row.photos.map(photo => `minmax(0, ${photo.ratio}fr)`).join(' ')
      }}
     >
      {row.photos.map(({attachment}) => (
       <MessageAttachment key={attachment.id} attachment={attachment} {...props} />
      ))}
     </div>
    )
   )}
  </div>
 );
}

function BlurredPhoto({src}: {src: string}) {
 return (
  <span data-slot="blurred-photo" className="pointer-events-none absolute inset-0 grid overflow-hidden">
   <img src={src} alt="" className="absolute size-full scale-110 object-cover blur-md" />
  </span>
 );
}

/** Компонент только показывает: доступность, предпросмотр и скачивание приходят из модели. */
function AttachmentView({messageId, attachment, authorName, sentAt, pending, voiceFooter}: MessageAttachmentProps) {
 const root = useRef<HTMLDivElement>(null);
 const trigger = useRef<HTMLButtonElement>(null);
 const [painted, setPainted] = useState<string>();
 const [menuAt, setMenuAt] = useState<{x: number; y: number} | undefined>(undefined);
 const {
  isImage,
  imageSize,
  isAudio,
  available,
  preview,
  previewCancelled,
  previewProgress,
  fullPreview,
  fullProgress,
  fullError,
  error,
  busy,
  copying,
  copyError,
  open,
  actions
 } = useMessageAttachment({
  messageId,
  attachment,
  root
 });
 const savedPath = useSavedAttachment(messageId, attachment.id);
 const savedActions = savedPath && (
  <SavedFileActions path={savedPath} onMissing={() => forgetSavedAttachment(messageId, attachment.id, savedPath)} />
 );
 const menuItems = attachmentMenuItems({
  available,
  mime: attachment.mime,
  loaded: !!preview && !error,
  copying,
  saving: busy,
  name: attachment.name
 });

 if (isImage) {
  function selectAction(id: AttachmentActionId) {
   if (id === 'copy') void actions.copy();
   else actions.download();
  }
  const frame = imageSize
   ? ({
      '--photo-width': Math.min(320, imageSize.width, (420 * imageSize.width) / imageSize.height) + 'px',
      '--photo-ratio': imageSize.width + ' / ' + imageSize.height
     } as CSSProperties)
   : undefined;
  const canRetry = available && !!error;
  const canResume = available && previewCancelled;
  const inlineActionLabel = canResume ? 'Загрузить изображение' : canRetry ? retryImageLabel : 'Открыть фото';
  const compact = attachment.previewPlaceholder;
  const inlinePreview =
   available && !error && compact && compact.length <= 1368 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)
    ? 'data:image/webp;base64,' + compact
    : undefined;
  const placeholder = canRetry ? (
   <span className="absolute inset-0 grid place-items-center overflow-hidden rounded-[inherit] border border-white/10 bg-neutral-950">
    <ImageOff className="size-7 text-neutral-500" strokeWidth={1.5} aria-hidden="true" />
    <span className="attachment-retry-icon absolute grid size-11 place-items-center rounded-full border border-white/30 bg-black text-white">
     <RotateCw size={19} aria-hidden="true" />
    </span>
    <span className="sr-only" role="status">
     Не удалось загрузить изображение
    </span>
   </span>
  ) : (
   <span
    className={cn(
     'attachment-image-placeholder',
     'text-muted-foreground flex min-h-[120px] items-center justify-center gap-2 p-5 text-xs leading-[normal] whitespace-normal'
    )}
    role="status"
   >
    {!available ? (
     <>
      <FileWarning aria-hidden="true" />
      Изображение недоступно
     </>
    ) : canResume ? (
     'Загрузка отменена'
    ) : (
     'Загрузка изображения…'
    )}
   </span>
  );
  return (
   <div
    ref={root}
    className={cn('message-attachment message-attachment-image', imageAttachmentShell)}
    style={frame}
    aria-label="Изображение"
   >
    <div
     className="attachment-image-surface relative max-w-full"
     onContextMenu={event => {
      // Меню картинки не должно открывать меню сообщения и нативное меню WebView.
      event.preventDefault();
      event.stopPropagation();
      setMenuAt({x: event.clientX, y: event.clientY});
     }}
    >
     <TooltipLabel content={inlineActionLabel}>
      <button
       ref={trigger}
       type="button"
       className={cn(
        'attachment-preview attachment-image-trigger',
        'relative grid w-full max-w-full place-items-center',
        'text-muted-foreground overflow-hidden rounded-md border-0 bg-transparent p-0 text-center text-xs leading-[normal]',
        canRetry || canResume ? 'attachment-image-retry cursor-pointer' : 'cursor-zoom-in disabled:cursor-default'
       )}
       disabled={!available}
       aria-label={`${inlineActionLabel} ${attachment.name}`}
       onClick={canRetry || canResume ? actions.retry : () => actions.setOpen(true)}
       onKeyDown={event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        setMenuAt({x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2});
       }}
      >
       {inlinePreview && (!preview || painted !== preview) && <BlurredPhoto src={inlinePreview} />}
       {inlinePreview && canResume && (
        <span className="absolute grid size-11 place-items-center rounded-full bg-black/80 text-white">
         <Download size={17} aria-hidden="true" />
        </span>
       )}
       {available && preview && !error ? (
        <img
         className={cn(
          'absolute inset-0 m-auto block h-auto max-h-full w-auto max-w-full object-contain',
          inlinePreview && painted !== preview && 'opacity-0'
         )}
         decoding="async"
         src={preview}
         alt="Изображение из переписки"
         onLoad={event => {
          setPainted(preview);
          actions.rememberImageSize(event.currentTarget);
         }}
         onError={() => actions.setError('Не удалось показать изображение.')}
        />
       ) : (
        !inlinePreview && placeholder
       )}
      </button>
     </TooltipLabel>
     {previewProgress && !preview && !error && !canResume && (
      <AttachmentImageTransfer
       progress={previewProgress}
       onCancel={() => {
        actions.cancelPreview();
        trigger.current?.focus();
       }}
      />
     )}
    </div>
    {savedActions ? (
     <div className="flex justify-end">{savedActions}</div>
    ) : (
     attachment.cached && attachment.expired && <p className="attachment-cache-status">{cacheNote(attachment)}</p>
    )}
    {copyError && (
     <p className="attachment-copy-status" role="status">
      {copyError}
     </p>
    )}
    {menuAt && (
     <AttachmentContextMenu
      key={`${menuAt.x}:${menuAt.y}`}
      position={menuAt}
      items={menuItems}
      label={`Действия с изображением ${attachment.name}`}
      returnFocus={trigger}
      onClose={() => setMenuAt(undefined)}
      onSelect={selectAction}
     />
    )}
    <Dialog.Root open={open && available} onOpenChange={actions.setOpen}>
     {open && available && (
      <AttachmentImageViewer
       name={attachment.name}
       authorName={authorName}
       sentAt={sentAt}
       items={menuItems}
       onSelect={selectAction}
       thumbnail={trigger}
       canZoom={!!fullPreview && !fullError}
       onDismiss={() => actions.setOpen(false)}
       copyError={copyError}
      >
       {fullPreview && !fullError ? (
        <img
         className="block h-auto max-h-[calc(100dvh-8rem)] w-auto max-w-full object-contain"
         src={fullPreview}
         alt="Изображение из переписки"
         onError={actions.setViewerError}
        />
       ) : fullError || canRetry ? (
        <button
         type="button"
         className="attachment-image-retry relative aspect-4/3 max-h-[calc(100dvh-8rem)] w-80 max-w-full cursor-pointer overflow-hidden rounded-md border-0 p-0"
         aria-label={retryImageLabel}
         onClick={actions.retry}
        >
         {fullError || placeholder}
        </button>
       ) : (
        <div className="relative max-w-full">
         {preview && !error ? (
          <img
           className="block h-auto max-h-[calc(100dvh-8rem)] w-auto max-w-full object-contain"
           src={preview}
           alt="Изображение из переписки"
          />
         ) : inlinePreview ? (
          <span className="relative block aspect-4/3 w-80 max-w-full overflow-hidden">
           <BlurredPhoto src={inlinePreview} />
          </span>
         ) : (
          <span className="relative grid aspect-4/3 w-80 max-w-full place-items-center">{placeholder}</span>
         )}
         {fullProgress && (
          <div className={preview && !error ? 'absolute right-2 bottom-2 size-12' : 'absolute inset-0'}>
           <AttachmentImageTransfer progress={fullProgress} onCancel={actions.cancelViewer} />
          </div>
         )}
        </div>
       )}
      </AttachmentImageViewer>
     )}
    </Dialog.Root>
   </div>
  );
 }
 const voiceMessage = isVoiceMessage(attachment.name);
 if (isAudio && (available || voiceMessage))
  return (
   <div
    ref={root}
    className={cn('message-attachment message-attachment-card', cardAttachmentShell, voiceMessage && 'w-72')}
    aria-label={voiceMessage ? 'Голосовое сообщение' : 'Аудио'}
   >
    <AttachmentAudio
     messageId={messageId}
     attachment={attachment}
     savedActions={savedActions}
     pending={pending}
     available={available}
     voiceFooter={voiceFooter}
    />
   </div>
  );
 return (
  <div
   ref={root}
   className={cn('message-attachment message-attachment-card', cardAttachmentShell)}
   aria-label="Вложение"
  >
   <FileCard
    mime={attachment.mime}
    name={attachment.name}
    size={attachment.size}
    available={available || !!savedPath}
    note={!available && !savedPath ? 'Файл больше недоступен' : undefined}
    busy={busy}
    onDownload={() => {
     actions.download();
    }}
    savedActions={savedActions}
   />
   {!savedPath && attachment.cached && attachment.expired && (
    <p className="attachment-cache-status">{cacheNote(attachment)}</p>
   )}
   {error && available && (
    <p className="attachment-error" role="status">
     {error}
    </p>
   )}
  </div>
 );
}

type FileCardProps = {
 mime: string;
 name: string;
 size: number;
 available: boolean;
 note?: string;
 busy?: boolean;
 onDownload?: () => void;
 savedActions?: ReactNode;
};
/** assistant-ui Elements File surface; Sombra supplies size/name and its own safe download. */
function FileCard({mime, name, size, available, note, busy, onDownload, savedActions}: FileCardProps) {
 return (
  <FileRoot
   className={cn(
    'attachment-file-card',
    'bg-background/85 text-foreground hover:bg-background/90 w-full min-w-0 backdrop-blur-md dark:bg-black/85 dark:hover:bg-black/90'
   )}
  >
   {available ? (
    <FileIconDisplay mimeType={mime} />
   ) : (
    <FileIconDisplay>
     <FileWarning className="size-5" />
    </FileIconDisplay>
   )}
   <div className="flex min-w-0 flex-1 flex-col gap-0.5">
    <TooltipLabel content={name}>
     <FileName>{name || fileLabel(mime)}</FileName>
    </TooltipLabel>
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
     <FileSize bytes={size} className="text-xs" />
     {note && <span className="text-muted-foreground text-xs">{note}</span>}
    </span>
   </div>
   {savedActions ||
    (available && onDownload && (
     <FileDownload filename={name} busy={busy} onDownload={onDownload} className="size-8" />
    ))}
  </FileRoot>
 );
}

/** Аудио: байты декодируются один раз через общий кэш и делятся между карточками. */
function AttachmentAudio({
 messageId,
 attachment,
 pending,
 available,
 voiceFooter,
 savedActions
}: MessageAttachmentProps & {available: boolean; savedActions?: ReactNode}) {
 const root = useRef<HTMLDivElement>(null);
 const {url, error, failed, busy, visible, actions} = useAttachmentAudio({
  messageId,
  attachment,
  root,
  enabled: !pending && available
 });
 const player = !!url && !failed;
 const conversationAudio = useConversationAudio();
 const voiceMessage = isVoiceMessage(attachment.name);
 const status = available ? error : 'Файл больше недоступен';
 return (
  <div ref={root} className={cn('attachment-audio', 'flex max-w-full min-w-0 flex-col')}>
   {player || voiceMessage ? (
    <>
     <div className={cn('attachment-player', 'group relative max-w-full min-w-0')}>
      <AudioPlayer
       src={player ? url : undefined}
       title={attachment.name}
       playbackControl={conversationAudio?.control(messageId, attachment.id)}
       className={voiceMessage ? undefined : 'dark:bg-background'}
       voiceMessage={voiceMessage}
       voiceFooter={voiceFooter}
       onPlaybackStateChange={actions.setPlaying}
       onPlaybackError={actions.playbackFailed}
      />
      {!savedActions && !voiceMessage && (
       <TooltipLabel content="Скачать аудиофайл">
        <button
         type="button"
         className={audioDownloadButton}
         disabled={busy}
         aria-label={`Скачать ${attachment.name}`}
         onClick={event => {
          event.stopPropagation();
          actions.download();
         }}
        >
         <Download size={16} />
        </button>
       </TooltipLabel>
      )}
     </div>
     {(!voiceMessage || savedActions || (attachment.cached && attachment.expired)) && (
      <div
       className={cn(
        'attachment-audio-meta',
        'text-muted-foreground m-0 flex flex-wrap items-center gap-1 px-0.5 pt-1.5 text-[11px] [overflow-wrap:anywhere] whitespace-normal'
       )}
      >
       <FileSize bytes={attachment.size} />
       {savedActions ? (
        <span className="ml-auto">{savedActions}</span>
       ) : (
        attachment.cached && attachment.expired && <span>· {cacheNote(attachment)}</span>
       )}
      </div>
     )}
    </>
   ) : (
    <FileCard
     mime={attachment.mime}
     name={attachment.name}
     size={attachment.size}
     available
     note={!error && visible ? 'Загрузка аудио…' : undefined}
     busy={busy}
     savedActions={savedActions}
     onDownload={() => {
      actions.download();
     }}
    />
   )}
   {status && (
    <div className={cn('attachment-audio-status', 'flex items-start gap-2 px-0.5')}>
     <p className="attachment-error" role="status">
      {status}
     </p>
     {voiceMessage && available && failed && (
      <Button
       type="button"
       variant="ghost"
       size="icon-xs"
       aria-label="Скачать голосовое сообщение"
       disabled={busy}
       onClick={actions.download}
      >
       <Download size={16} />
      </Button>
     )}
     {!player && !failed && available && (
      <TooltipLabel content="Повторить загрузку">
       <button type="button" className={audioRetryButton} aria-label="Повторить загрузку аудио" onClick={actions.retry}>
        <RotateCw size={16} />
       </button>
      </TooltipLabel>
     )}
    </div>
   )}
  </div>
 );
}
