import type {VoiceStore} from './voice-store';

export function retryMicrophone(error: unknown, recovery: boolean) {
 const name = (error as DOMException | undefined)?.name;
 if (name === 'NotAllowedError' || name === 'SecurityError') return false;
 return recovery || name === 'NotFoundError' || name === 'OverconstrainedError';
}

// Coalesce device changes during admission or another operation. Only a new event
// can retry a failed request, never a busy -> idle transition by itself.
export function watchMissingMicrophone(store: VoiceStore, recover: () => void) {
 const devices = navigator.mediaDevices;
 let queued = false;
 function flush() {
  const {busy, microphoneLost} = store.getState();
  if (!queued || busy || !microphoneLost) return;
  queued = false;
  recover();
 }
 function changed() {
  queued = true;
  flush();
 }
 devices?.addEventListener('devicechange', changed);
 const unsubscribe = store.subscribe((state, previous) => {
  if (previous.busy && !state.busy) flush();
 });
 return () => {
  queued = false;
  unsubscribe();
  devices?.removeEventListener('devicechange', changed);
 };
}
