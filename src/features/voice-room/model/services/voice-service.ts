import {api} from '@/shared/api';
import type {VoiceAvailability, VoiceClient, VoicePoll, VoiceSignalPayload} from '@/shared/types';

/** Голосовая комната: вход, опрос сигнализации, выход и обмен сигналами WebRTC. */
export const voiceService = {
 join: (payload: VoiceClient & VoiceAvailability) =>
  api.voice.join<VoicePoll>({...payload, supportsLiveKit: true, supportsVoiceAssistant: true}),
 poll: (payload: VoiceClient & VoiceAvailability & {after: number; refreshIce?: boolean}) =>
  api.voice.poll<VoicePoll>(payload),
 assistantStart: (payload: VoiceClient & {requestId: string}) => api.voice.assistantStart(payload),
 assistantStop: (payload: VoiceClient & {generation: string}) => api.voice.assistantStop(payload),
 assistantListen: (payload: VoiceClient & {generation: string; enabled: boolean; holdSequence?: number}) =>
  api.voice.assistantListen(payload),
 assistantVideoReady: (payload: VoiceClient & {generation: string}) => api.voice.assistantVideoReady(payload),
 assistantInput: (payload: VoiceClient & {generation: string; requestId: string; text: string}) =>
  api.voice.assistantInput(payload),
 leave: (payload: VoiceClient) => api.voice.leave(payload),
 signal: (payload: VoiceClient & {target: string; payload: VoiceSignalPayload}) => api.voice.signal(payload)
};
