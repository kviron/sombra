export type VoicePresence = {user: string; muted: boolean; deaf: boolean; kind?: 'assistant'};

export type VoicePeer = {
 presentationAudio?: boolean;
 client: string;
 user: string;
 muted?: boolean;
 deaf?: boolean;
 kind?: 'assistant';
};
export type VoiceAssistant = {
 state: 'idle' | 'starting' | 'active' | 'stopping' | 'failed';
 generation?: string;
 canStart: boolean;
 canStop: boolean;
 listening: boolean;
 pushToTalk?: boolean;
 listeningApplied?: boolean;
 camera: boolean;
 awaitingVideo?: boolean;
 reason?: string;
};
export type VoiceAvailability = {muted: boolean; deaf: boolean};
export type VoiceClient = {room: string; client: string};
export type VoiceSignalPayload = {
 connectionId?: string;
 iceVersion?: number;
 restartOf?: string;
 restart?: string;
 replace?: boolean;
 description?: RTCSessionDescriptionInit;
 candidate?: RTCIceCandidateInit;
 candidates?: RTCIceCandidateInit[];
};
export type VoicePollRequest = VoiceClient & VoiceAvailability & {after: number; refreshIce?: boolean};
export type VoiceSignalRequest = VoiceClient & {target: string; payload: VoiceSignalPayload};
export type VoicePoll = {
 assistant?: VoiceAssistant;
 peers: VoicePeer[];
 signals: {
  id: number;
  from: string;
  payload: VoiceSignalPayload;
 }[];
 cursor: number;
 iceServers: RTCIceServer[];
 iceTtlSeconds?: number;
 liveKit?: {url: string; token: string};
};
