/** Byte counts describe the current response, not the size of the original photo. */
export type AttachmentProgress = {received: number; total?: number};

export type AttachmentTransfer = {
 signal: AbortSignal;
 onProgress: (progress: AttachmentProgress) => void;
};

const responseLimit = 16 * 1024 * 1024;

/** The server may compress or chunk the response. A percentage is valid only for a known decoded size. */
export async function readAttachmentResponse(response: Response, transfer: AttachmentTransfer): Promise<unknown> {
 if (!response.body) return response.json();
 const encoding = response.headers.get('content-encoding');
 const length = Number(response.headers.get('content-length'));
 const total =
  (!encoding || encoding === 'identity') && Number.isSafeInteger(length) && length > 0 ? length : undefined;
 const reader = response.body.getReader();
 const decoder = new TextDecoder();
 const parts: string[] = [];
 let received = 0;
 let lastReport = -Infinity;
 try {
  for (;;) {
   transfer.signal.throwIfAborted();
   const {done, value} = await reader.read();
   transfer.signal.throwIfAborted();
   if (done) break;
   received += value.byteLength;
   if (received > responseLimit) throw new Error('Ответ с изображением слишком большой.');
   parts.push(decoder.decode(value, {stream: true}));
   const now = performance.now();
   if (now - lastReport >= 60 || received === total) {
    lastReport = now;
    transfer.onProgress({received, ...(total !== undefined && received <= total && {total})});
   }
  }
  parts.push(decoder.decode());
  return JSON.parse(parts.join(''));
 } catch (reason) {
  void reader.cancel().catch(() => undefined);
  throw reason;
 } finally {
  reader.releaseLock();
 }
}
