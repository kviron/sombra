import type {ChatMessage} from '@/shared/types';

export function matchesAlbum(ids: readonly string[], count: number, message: Pick<ChatMessage, 'attachments'>) {
 return (
  ids.length === count &&
  message.attachments?.length === count &&
  ids.every((id, index) => message.attachments?.[index].id === id)
 );
}

/** Отдельный сигнал каждому файлу; подтверждённые ID никогда не смещаются при отмене. */
export function createAttachmentBatch<T>(files: readonly T[], uploadedIds: readonly string[]) {
 let publishing = false;
 const slots = files.map((file, index) => ({file, id: uploadedIds[index], controller: new AbortController()}));
 return {
  slots,
  cancel(index: number) {
   const slot = slots[index];
   if (publishing || !slot || slot.controller.signal.aborted) return false;
   slot.controller.abort();
   return true;
  },
  async stage(
   upload: (file: T, index: number, signal: AbortSignal) => Promise<string>,
   confirmed: (index: number) => void
  ) {
   for (const [index, slot] of slots.entries()) {
    const signal = slot.controller.signal;
    if (signal.aborted || slot.id) continue;
    try {
     const id = await upload(slot.file, index, signal);
     if (signal.aborted) continue;
     if (!id) throw new Error('Сервер не подтвердил загрузку вложения.');
     slot.id = id;
     confirmed(index);
    } catch (error) {
     if (!signal.aborted) throw error;
    }
   }
  },
  retained() {
   const kept = slots.filter(slot => !slot.controller.signal.aborted);
   return {files: kept.map(slot => slot.file), ids: kept.flatMap(slot => (slot.id ? [slot.id] : []))};
  },
  commit() {
   publishing = true;
  }
 };
}

/** Отменённые вложения не должны порождать пустое сообщение. */
export function hasOutgoingContent(text: string, files: readonly unknown[]) {
 return !!text.trim() || files.length > 0;
}
