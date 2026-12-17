// A browser permission prompt may outlive the call, even after a timeout or abort.
export function requestTrack(
 capture: (active: () => boolean) => Promise<MediaStreamTrack>,
 release: (track: MediaStreamTrack) => void,
 isCurrent: () => boolean,
 signal?: AbortSignal,
 timeoutMs = 30_000
) {
 return new Promise<MediaStreamTrack>((resolve, reject) => {
  let settled = false;
  const active = () => !settled && !signal?.aborted && isCurrent();
  function finish() {
   settled = true;
   clearTimeout(timer);
   signal?.removeEventListener('abort', cancel);
  }
  function cancel() {
   finish();
   reject(new DOMException('Подключение отменено.', 'AbortError'));
  }
  const timer = setTimeout(() => {
   if (!active()) return cancel();
   finish();
   reject(new DOMException('Истекло время ожидания доступа к устройству. Повторите подключение.', 'TimeoutError'));
  }, timeoutMs);
  if (!active()) return cancel();
  signal?.addEventListener('abort', cancel, {once: true});
  void capture(active).then(
   track => {
    if (!active()) {
     release(track);
     if (!settled) cancel();
     return;
    }
    finish();
    resolve(track);
   },
   error => {
    if (settled) return;
    if (!active()) return cancel();
    finish();
    reject(error);
   }
  );
 });
}
