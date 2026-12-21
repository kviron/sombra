import {useEffect, useRef, useState, type RefObject} from 'react';
import {useStore} from 'zustand';
import type {AttachmentProgress} from '@/shared/lib/attachment-transfer';
import type {AttachmentFile, MessageAttachmentMetadata} from '@/shared/types';
import {attachmentCategory} from './conversation-materials';
import {attachmentPreviews, previewScope, syncPreviewScope} from './attachment-preview';
import {hasImageSize, type AttachmentPreviewCache} from './attachment-preview-cache';
import {observeAttachmentVisibility} from './attachment-preview-observer';
import {createMessageAttachmentModel} from './message-attachment';
import {
 attachmentAvailable,
 attachmentBlob,
 attachmentIdentity,
 imageMimes,
 isImageMime
} from './message-attachment-rules';
import {messageService} from './services/message-service';

type Options = {
 messageId: string;
 attachment: MessageAttachmentMetadata;
 root: RefObject<HTMLDivElement | null>;
};

/**
 * Единственное место логики вложения: доступность, ленивый предпросмотр и скачивание.
 * Компонент получает готовые данные и колбэки.
 */
export function useMessageAttachment({messageId, attachment, root}: Options) {
 const [model] = useState(createMessageAttachmentModel);
 const state = useStore(model.store);
 const alive = useRef(true);
 const inlineLease = useRef<ReturnType<AttachmentPreviewCache['acquire']> | undefined>(undefined);
 const viewerLease = useRef<ReturnType<AttachmentPreviewCache['acquire']> | undefined>(undefined);
 const viewportObserver = useRef<ReturnType<typeof observeAttachmentVisibility> | undefined>(undefined);
 const isImage = isImageMime(attachment.mime);
 const isAudio = !isImage && attachmentCategory(attachment.name, attachment.mime) === 'audio';
 const available = attachmentAvailable(attachment);
 const scope = previewScope();
 const identity = attachmentIdentity(scope, messageId, attachment);
 const useThumbnail = isImage && attachment.mime !== 'image/gif' && !attachment.expired;
 const previewKey = useThumbnail ? identity + ':thumbnail' : identity;
 const [original, setOriginal] = useState<{identity: string; url?: string; error?: string}>();
 const [originalProgress, setOriginalProgress] = useState<{identity: string; progress: AttachmentProgress}>();
 const previewCancelled = state.cancelledPreview === previewKey;
 const samePreview = state.previewIdentity === previewKey;
 const shownPreview = samePreview ? state.preview : undefined;
 // A thumbnail request may return the original from disk or the server.
 const needsOriginal = useThumbnail && !(shownPreview && attachmentPreviews.isOriginal(previewKey, shownPreview));
 const imageSize = hasImageSize(attachment)
  ? attachment
  : samePreview
    ? state.imageSize
    : attachmentPreviews.imageSize(previewKey);

 useEffect(() => {
  alive.current = true;
  return () => {
   alive.current = false;
  };
 }, []);

 // Предпросмотр идёт через общий кэш; устаревшие ответы гасит область аккаунта.
 useEffect(() => {
  syncPreviewScope();
  model.actions.startPreview(previewKey);
  if (!isImage || !available || previewCancelled) return;
  let current = true;
  const owner = {
   active: false,
   priority: 0,
   notify: (url: string | undefined, reason?: unknown) => {
    if (!current) return;
    model.actions.setPreview(url, reason);
   },
   notifyProgress: (progress: AttachmentProgress | undefined) => {
    if (current) model.actions.setPreviewProgress(progress);
   }
  };
  const handle = attachmentPreviews.acquire(
   previewKey,
   owner,
   transfer =>
    messageService.attachment<AttachmentFile>(
     {message: messageId, attachment_id: attachment.id, ...(useThumbnail && {thumbnail: true})},
     transfer
    ),
   file => {
    // Растровый MIME проверяется до кэша: SVG, HTML и внешние ссылки не принимаются.
    if (!imageMimes.has(file.mime)) throw new Error('Предпросмотр этого файла недоступен.');
    return attachmentBlob(file);
   },
   () => previewScope() === scope
  );
  inlineLease.current = handle;
  // Proximity starts loading; a visible row keeps its first frame while the image decodes.
  let near = false;
  let visible = false;
  const update = () => {
   if (!current) return;
   const open = model.store.getState().open;
   handle.update(open || near || visible, open ? 3 : visible ? 2 : 1);
  };
  const unsubscribe = model.store.subscribe((next, previous) => {
   if (next.open !== previous.open) update();
  });
  const element = root.current;
  let preloadObserver: ReturnType<typeof observeAttachmentVisibility> | undefined;
  if (element && typeof IntersectionObserver !== 'undefined') {
   let scrollRoot: HTMLElement | null = element.parentElement;
   while (scrollRoot && !/(auto|scroll)/.test(getComputedStyle(scrollRoot).overflowY))
    scrollRoot = scrollRoot.parentElement;
   preloadObserver = observeAttachmentVisibility(scrollRoot, element, '600px 0px', intersects => {
    near = intersects;
    update();
   });
   viewportObserver.current = observeAttachmentVisibility(scrollRoot, element, '0px', intersects => {
    if (!current) return;
    visible = intersects;
    if (!visible) {
     const size = attachmentPreviews.imageSize(previewKey);
     if (size) model.actions.applyImageSize(size);
    }
    update();
   });
  } else {
   near = true;
  }
  update();
  const release = () => {
   if (!current) return;
   current = false;
   unsubscribe();
   preloadObserver?.disconnect();
   viewportObserver.current?.disconnect();
   viewportObserver.current = undefined;
   handle.release();
   if (inlineLease.current === handle) inlineLease.current = undefined;
  };
  const reset = () => {
   release();
   model.actions.startPreview('');
   model.actions.setOpen(false);
  };
  window.addEventListener('authchange', reset);
  window.addEventListener('attachmentcachechange', reset);
  return () => {
   release();
   window.removeEventListener('authchange', reset);
   window.removeEventListener('attachmentcachechange', reset);
  };
 }, [
  model,
  root,
  previewKey,
  scope,
  messageId,
  attachment.id,
  isImage,
  available,
  useThumbnail,
  previewCancelled,
  state.retry
 ]);

 useEffect(() => {
  if (!available || !needsOriginal || !state.open) return;
  const handle = attachmentPreviews.acquire(
   identity,
   {
    active: true,
    priority: 3,
    notifyProgress: progress => setOriginalProgress(progress ? {identity, progress} : undefined),
    notify: (url, reason) =>
     setOriginal({
      identity,
      url,
      error: reason instanceof Error ? reason.message : reason ? 'Не удалось открыть изображение.' : undefined
     })
   },
   transfer => messageService.attachment<AttachmentFile>({message: messageId, attachment_id: attachment.id}, transfer),
   file => {
    if (!isImageMime(file.mime) || file.thumbnail) throw new Error('Полное изображение недоступно.');
    return attachmentBlob(file);
   },
   () => previewScope() === scope
  );
  viewerLease.current = handle;
  return () => {
   handle.release();
   if (viewerLease.current === handle) viewerLease.current = undefined;
  };
 }, [identity, needsOriginal, available, state.open, state.retry, messageId, attachment.id, scope]);

 useEffect(() => {
  if (!available || !isImage) model.actions.setOpen(false);
 }, [available, isImage, model]);

 const originalPreview = needsOriginal
  ? original?.identity === identity
    ? original
    : undefined
  : {url: shownPreview, error: state.error};
 return {
  isImage,
  imageSize,
  isAudio,
  available,
  preview: shownPreview,
  previewCancelled,
  previewProgress: samePreview ? state.previewProgress : undefined,
  fullProgress: needsOriginal
   ? originalProgress?.identity === identity
     ? originalProgress.progress
     : undefined
   : state.previewProgress,
  fullPreview: originalPreview?.url,
  fullError: originalPreview?.error,
  error: state.error,
  busy: state.busy,
  copying: state.copying,
  copyError: state.copyError,
  open: state.open,
  actions: {
   rememberImageSize: (image: HTMLImageElement) => {
    if (
     imageSize ||
     !attachmentPreviews.rememberImageSize(previewKey, image.currentSrc, {
      width: image.naturalWidth,
      height: image.naturalHeight
     })
    )
     return;
    // Recheck even if the photo finished loading while already outside the viewport.
    viewportObserver.current?.recheck();
   },
   setOpen: (open: boolean) => {
    if (!open) {
     setOriginal(undefined);
     setOriginalProgress(undefined);
    }
    model.actions.setOpen(open);
   },
   cancelPreview: () => {
    inlineLease.current?.cancel();
    model.actions.cancelPreview(previewKey);
   },
   cancelViewer: () => {
    if (needsOriginal) viewerLease.current?.cancel();
    else {
     inlineLease.current?.cancel();
     model.actions.cancelPreview(previewKey);
    }
    setOriginal(undefined);
    setOriginalProgress(undefined);
    model.actions.setOpen(false);
   },
   setError: model.actions.setError,
   setViewerError: () => setOriginal({identity, error: 'Не удалось показать полное изображение.'}),
   retry: () => {
    setOriginal(undefined);
    model.actions.retryLoad();
   },
   copy: () =>
    model.actions.copy({
     preview: originalPreview?.url,
     loadOriginal: needsOriginal
      ? async () => {
         const file = await messageService.attachment<AttachmentFile>({
          message: messageId,
          attachment_id: attachment.id
         });
         if (!isImageMime(file.mime) || file.thumbnail) throw new Error('Полное изображение недоступно.');
         return attachmentBlob(file);
        }
      : undefined,
     available,
     mime: attachment.mime,
     isAlive: () => alive.current
    }),
   download: () =>
    model.actions.download({
     name: attachment.name,
     messageId,
     attachmentId: attachment.id,
     available,
     isAlive: () => alive.current
    })
  }
 };
}
