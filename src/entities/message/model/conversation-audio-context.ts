import {createContext, useContext} from 'react';
import type {AudioPlaybackControl} from '@/shared/ui/elements-media';

export type ConversationAudioPlayback = {playing: boolean; position: number; duration: number; error: string};

export type ConversationAudioContextValue = {
 control: (message: string, attachment: string) => AudioPlaybackControl | undefined;
};

export const ConversationAudioContext = createContext<ConversationAudioContextValue | null>(null);
export const useConversationAudio = () => useContext(ConversationAudioContext);
