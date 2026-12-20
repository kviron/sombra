// Состояние одного вложения: ленивая загрузка картинки, предпросмотр, просмотр, копирование и скачивание.
import {toast} from 'sonner';
import {createStore} from 'zustand/vanilla';
import type {AttachmentProgress} from '@/shared/lib/attachment-transfer';
import {copyImageToClipboard, previewImageBlob} from './attachment-clipboard';
import {attachmentPreviews, downloadAttachment} from './attachment-preview';
import type {ImageSize} from './attachment-preview-cache';
import {attachmentCopyError, canCopyAttachment} from './message-attachment-rules';

export type MessageAttachmentState = {
 preview: string | undefined;
 previewIdentity: string;
 cancelledPreview?: string;
 previewProgress?: AttachmentProgress;
 imageSize?: ImageSize;
 error: string;
 busy: boolean;
 copying: boolean;
 copyError: string;
 open: boolean;
 retry: number;
};

const initialState: MessageAttachmentState = {
 preview: undefined,
 previewIdentity: '',
 error: '',
 busy: false,
 copying: false,
 copyError: '',
 open: false,
 retry: 0
};

export type AttachmentDownloadArgs = {
 name: string;
 messageId: string;
 attachmentId: string;
 available: boolean;
 isAlive: () => boolean;
};
export type AttachmentCopyArgs = {
 preview: string | undefined;
 loadOriginal?: () => Promise<Blob>;
 available: boolean;
 mime: string;
 isAlive: () => boolean;
};

export function createMessageAttachmentModel() {
 const store = createStore<MessageAttachmentState>(() => initialState);

 const actions = {
  /** Новый файл или аккаунт: старый предпросмотр и ошибка больше не относятся к вложению. */
  startPreview(identity: string) {
   store.setState(state => ({
    preview: undefined,
    previewProgress: undefined,
    error: '',
    copyError: '',
    previewIdentity: identity,
    imageSize: state.previewIdentity === identity ? state.imageSize : attachmentPreviews.imageSize(identity)
   }));
  },
  applyImageSize(size: ImageSize) {
   if (store.getState().imageSize !== size) store.setState({imageSize: size});
  },
  setPreview(preview: string | undefined, reason?: unknown) {
   if (!reason) store.setState(preview ? {preview, error: ''} : {preview});
   else
    store.setState({
     preview,
     error: reason instanceof Error ? reason.message : 'Не удалось загрузить вложение.'
    });
  },
  setPreviewProgress(previewProgress?: AttachmentProgress) {
   store.setState({previewProgress});
  },
  cancelPreview(identity: string) {
   store.setState({cancelledPreview: identity, previewProgress: undefined, open: false});
  },
  setError(error: string) {
   store.setState({error});
  },
  setOpen(open: boolean) {
   store.setState({open});
  },
  retryLoad() {
   store.setState(state => ({error: '', copyError: '', cancelledPreview: undefined, retry: state.retry + 1}));
  },
  /** Скачивание не запускается повторно, пока идёт предыдущее, и для недоступного файла. */
  download({name, messageId, attachmentId, available, isAlive}: AttachmentDownloadArgs) {
   if (store.getState().busy || !available) return;
   void downloadAttachment({
    name,
    messageId,
    attachmentId,
    isAlive,
    onBusy: busy => store.setState({busy}),
    onError: error => store.setState({error})
   });
  },
  /**
   * Копирование использует полное изображение из просмотра либо запрашивает его через кэш.
   * Отказ буфера возвращается строкой и показывается рядом с картинкой, не трогая сам предпросмотр.
   */
  async copy({preview, loadOriginal, available, mime, isAlive}: AttachmentCopyArgs): Promise<string | undefined> {
   const load = preview ? () => previewImageBlob(preview) : loadOriginal;
   if (!load || store.getState().copying || !canCopyAttachment({available, mime, loaded: true})) return;
   store.setState({copying: true, copyError: ''});
   try {
    await copyImageToClipboard(await load());
    if (isAlive()) toast.success('Изображение скопировано');
    return;
   } catch {
    if (isAlive()) store.setState({copyError: attachmentCopyError});
    return attachmentCopyError;
   } finally {
    if (isAlive()) store.setState({copying: false});
   }
  }
 };

 return {store, actions};
}
