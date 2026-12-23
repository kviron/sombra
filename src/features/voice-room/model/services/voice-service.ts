import {api} from '@/shared/api';
import type {VoiceAvailability, VoiceClient, VoicePoll} from '@/shared/types';

/** Голосовая комната: вход, выход и управление ассистентом. */
export const voiceService = {
 join: (payload: VoiceClient & VoiceAvailability) =>
  api.voice.join<VoicePoll>({
   ...payload,
   supportsPresentationAudio: true,
   supportsLiveKit: true,
   supportsVoiceAssistant: true
  }),
 assistantStart: (payload: VoiceClient & {requestId: string}) => api.voice.assistantStart(payload),
 assistantStop: (payload: VoiceClient & {generation: string}) => api.voice.assistantStop(payload),
 assistantListen: (payload: VoiceClient & {generation: string; enabled: boolean; holdSequence?: number}) =>
  api.voice.assistantListen(payload),
 assistantVideoReady: (payload: VoiceClient & {generation: string}) => api.voice.assistantVideoReady(payload),
 assistantInput: (payload: VoiceClient & {generation: string; requestId: string; text: string}) =>
  api.voice.assistantInput(payload),
 leave: (payload: VoiceClient) => api.voice.leave(payload)
};
