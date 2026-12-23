import {ApiConnectionError} from '@/shared/api';
import type {VoiceAvailability} from '@/shared/types';
import {signalingService} from './services/signaling-service';
import {voiceService} from './services/voice-service';
import type {Call} from './voice-call';

export function createVoicePresence(
 call: Call,
 availability: () => VoiceAvailability,
 onDelay: (delayed: boolean) => void,
 isCurrent = () => true
) {
 const active = () => !call.stop && isCurrent();
 let admission: string | undefined;
 let retryDelay = 0;
 async function request(after: number, refreshIce: boolean) {
  if (!active()) return;
  if (!admission) {
   try {
    const data = await signalingService.poll({
     room: call.room,
     client: call.client,
     after,
     ...availability(),
     ...(refreshIce && {refreshIce})
    });
    return {data, readmitted: false};
   } catch (error) {
    // This legacy API reply identifies expired membership. Access denials must end the call.
    if (!active() || !(error instanceof Error) || error.message !== 'Соединение завершено. Войдите в комнату снова.')
     throw error;
    // LiveKit identity belongs to the existing SFU session. P2P peers need fresh signaling.
    admission = call.audioOnly ? call.client : crypto.randomUUID();
   }
  }
  if (!active()) return;
  const client = admission;
  const data = await voiceService.join({room: call.room, client, ...availability()});
  if (!isCurrent()) return;
  if (call.stop || Boolean(data.liveKit) !== Boolean(call.audioOnly)) {
   void voiceService.leave({room: call.room, client}).catch(() => {});
   if (!call.stop) throw new Error('Тип голосовой комнаты изменился. Войдите в неё снова.');
   return;
  }
  call.client = client;
  admission = undefined;
  return {data, readmitted: true};
 }
 async function poll(after: number, refreshIce = false) {
  if (!active()) return;
  try {
   const result = await request(after, refreshIce);
   if (!active()) return;
   if (retryDelay >= 2000) onDelay(false);
   retryDelay = 0;
   return result;
  } catch (error) {
   if (!active()) return;
   if (!(error instanceof ApiConnectionError)) throw error;
   retryDelay = retryDelay ? Math.min(retryDelay * 2, 5000) : 1000;
   if (retryDelay === 2000) onDelay(true);
  }
 }
 return {
  poll,
  interval: (normal: number) => Math.max(normal, retryDelay),
  stop() {
   if (isCurrent() && admission && admission !== call.client)
    void voiceService.leave({room: call.room, client: admission}).catch(() => {});
  }
 };
}
