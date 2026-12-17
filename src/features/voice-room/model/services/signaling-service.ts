import {api} from '@/shared/api';
import type {VoicePoll, VoicePollRequest, VoiceSignalRequest} from '@/shared/types';

export const signalingService = {
 async send(request: VoiceSignalRequest): Promise<void> {
  await api.voice.signal(request);
 },
 poll(request: VoicePollRequest): Promise<VoicePoll> {
  return api.voice.poll<VoicePoll>(request);
 }
};
