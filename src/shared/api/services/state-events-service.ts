import {Channel, tauri} from '../tauri';
import {clearSession, sessionEpoch} from '../transport';
import {createStateSync} from '../state-sync';
import type {StateStreamEvent} from '@/shared/types/state-events';

const voiceListeners = new Set<{epoch: number; wake: () => void}>();
function invalidateVoice(epoch: number) {
 if (epoch !== sessionEpoch()) return;
 for (const listener of [...voiceListeners]) {
  if (listener.epoch === epoch && voiceListeners.has(listener)) listener.wake();
 }
}

/** SSE shares the native session; WebViews never receive its cookie. */
export const stateEventsService = {
 subscribeVoiceInvalidation(wake: () => void) {
  const listener = {epoch: sessionEpoch(), wake};
  const stop = () => {
   voiceListeners.delete(listener);
   window.removeEventListener('authchange', stop);
  };
  voiceListeners.add(listener);
  window.addEventListener('authchange', stop);
  return stop;
 },
 start(refresh: () => Promise<unknown>) {
  const accountSession = sessionEpoch();
  const sync = createStateSync({
   refresh,
   isCurrent: () => sessionEpoch() === accountSession,
   unauthorized: clearSession,
   voiceInvalidated: () => invalidateVoice(accountSession),
   async connect(receive) {
    if (!tauri.isTauri()) {
     receive({kind: 'unsupported'});
     return () => {};
    }
    const id = crypto.randomUUID();
    const channel = new Channel<StateStreamEvent>();
    channel.onmessage = receive;
    try {
     await tauri.commands.stateEvents.start(id, channel);
    } catch (error) {
     void tauri.commands.stateEvents.stop(id).catch(() => {});
     throw error;
    }
    return () => {
     channel.onmessage = () => {};
     void tauri.commands.stateEvents.stop(id).catch(() => {});
    };
   }
  });
  const stop = () => {
   window.removeEventListener('authchange', stop);
   sync.stop();
  };
  window.addEventListener('authchange', stop);
  return {stop, wake: sync.wake};
 }
};
