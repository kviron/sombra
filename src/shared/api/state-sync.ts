import type {StateStreamEvent} from '../types/state-events';

type Options = {
 refresh: () => Promise<unknown>;
 connect: (receive: (event: StateStreamEvent) => void) => Promise<() => void>;
 unauthorized: () => void;
 voiceInvalidated?: () => void;
 isCurrent?: () => boolean;
};

/** One snapshot owner: healthy SSE stays silent; failures use bounded retries and fallback. */
export function createStateSync({refresh, connect, unauthorized, voiceInvalidated, isCurrent = () => true}: Options) {
 let stopped = false,
  healthy = false,
  unsupported = false;
 let epoch = 0,
  failures = 0;
 let dirty = false,
  scheduled = false,
  fetching = false;
 let close: (() => void) | undefined;
 let retry: ReturnType<typeof setTimeout> | undefined;
 let fallback: ReturnType<typeof setTimeout> | undefined;
 let deadline: ReturnType<typeof setTimeout> | undefined;
 let snapshotRetry: ReturnType<typeof setTimeout> | undefined;
 let snapshotFailures = 0;

 const requestSnapshot = () => {
  if (stopped) return;
  if (!isCurrent()) {
   stop();
   return;
  }
  clearTimeout(snapshotRetry);
  dirty = true;
  if (scheduled || fetching) return;
  scheduled = true;
  void Promise.resolve().then(async () => {
   scheduled = false;
   if (stopped || fetching || !isCurrent()) return;
   fetching = true;
   try {
    while (dirty && !stopped && isCurrent()) {
     dirty = false;
     try {
      await refresh();
      snapshotFailures = 0;
     } catch {
      // A quiet stream must not leave the UI stale after a transient state failure.
      if (!stopped)
       snapshotRetry = setTimeout(requestSnapshot, Math.min(30_000, 2000 * 2 ** Math.min(snapshotFailures++, 4)));
      break;
     }
    }
   } finally {
    fetching = false;
   }
  });
 };

 const poll = () => {
  if (stopped || healthy || fallback !== undefined) return;
  fallback = setTimeout(
   () => {
    fallback = undefined;
    requestSnapshot();
    poll();
   },
   unsupported ? 2000 : 10_000
  );
 };
 const endAttempt = () => {
  epoch++;
  clearTimeout(deadline);
  const dispose = close;
  close = undefined;
  dispose?.();
 };
 const stop = () => {
  if (stopped) return;
  stopped = true;
  clearTimeout(retry);
  clearTimeout(fallback);
  clearTimeout(snapshotRetry);
  endAttempt();
 };
 const open = () => {
  if (stopped || unsupported) return;
  if (!isCurrent()) {
   stop();
   return;
  }
  clearTimeout(retry);
  endAttempt();
  const attempt = epoch;
  const receive = (event: StateStreamEvent) => {
   if (stopped || attempt !== epoch) return;
   if (!isCurrent()) {
    stop();
    return;
   }
   if (event.kind === 'connected') {
    clearTimeout(deadline);
    clearTimeout(fallback);
    fallback = undefined;
    healthy = true;
    failures = 0;
    requestSnapshot(); // Always catch up after any reconnect, including a server restart.
    voiceInvalidated?.();
   } else if (event.kind === 'voice-invalidate') {
    if (healthy) voiceInvalidated?.();
   } else if (event.kind === 'changed') {
    requestSnapshot();
   } else if (event.kind === 'unauthorized') {
    stop();
    unauthorized();
   } else {
    healthy = false;
    unsupported = event.kind === 'unsupported';
    endAttempt();
    if (unsupported) {
     clearTimeout(fallback);
     fallback = undefined;
    }
    poll();
    if (!unsupported) retry = setTimeout(open, Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5)));
   }
  };
  deadline = setTimeout(() => receive({kind: 'disconnected'}), 15_000);
  void connect(receive)
   .then(dispose => {
    if (stopped || attempt !== epoch || !isCurrent()) dispose();
    else close = dispose;
   })
   .catch(() => receive({kind: 'disconnected'}));
 };

 requestSnapshot();
 poll();
 open();
 return {
  stop,
  wake() {
   if (stopped) return;
   requestSnapshot();
   if (!healthy && !unsupported) open();
  }
 };
}
