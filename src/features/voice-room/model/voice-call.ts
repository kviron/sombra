import {setCapturedTrackEnabled, stopCapturedTrack} from './voice-input';
import type {StatsSource} from './voice-inspection';
type MicrophoneGain = {
 context: AudioContext;
 source: MediaStreamAudioSourceNode;
 gain: GainNode;
 track: MediaStreamTrack;
};
export type Call = {
 room: string;
 onRemote?: (id: string, channel: RTCDataChannel | null) => void;
 client: string;
 stream: MediaStream;
 stop: boolean;
 changingMedia?: boolean;
 stopTransport?: () => void;
 refreshAssistant?: () => void;
 presentationAudio?: MediaStreamTrack;
 replacePresentationAudio?: (track: MediaStreamTrack | null) => Promise<void>;
 replaceTransportTrack?: (kind: TrackKind, track: MediaStreamTrack | null) => Promise<void>;
 setTransportMuted?: (muted: boolean) => void;
 presentationAudioSupported?: boolean;
 audioOnly?: boolean;
 presentation?: {track: MediaStreamTrack; restoreCamera: boolean};
 microphone?: MediaStreamTrack;
 outgoingReady?: boolean;
 micGain?: MicrophoneGain;
 members?: Set<string>;
 stopInputWatch?: () => void;
 inspectTransport?: () => Promise<StatsSource[]>;
 iceServers?: () => RTCIceServer[];
 trace?: (event: string, data?: Record<string, unknown>) => void;
 tracePeer?: (peer: string, event: string, data: Record<string, unknown>) => void;
};
export type TrackKind = 'audio' | 'video';

export function microphoneSource(context: AudioContext, gain: GainNode, track: MediaStreamTrack) {
 const source = context.createMediaStreamSource(new MediaStream([track]));
 source.connect(gain);
 return source;
}
export function stopMicrophoneGain(graph: MicrophoneGain) {
 graph.source.disconnect();
 graph.gain.disconnect();
 graph.track.stop();
 void graph.context.close();
}
export async function replaceLocalTrack(
 c: Call,
 kind: TrackKind,
 track: MediaStreamTrack | null,
 onLocal: (stream: MediaStream) => void,
 {keepPrevious = false} = {}
) {
 if (c.stop) {
  if (track) stopCapturedTrack(track);
  return false;
 }
 const previous = c.stream.getTracks().find(t => t.kind === kind);
 if (track && previous) setCapturedTrackEnabled(track, previous.enabled);
 if (previous) c.stream.removeTrack(previous);
 if (track) c.stream.addTrack(track);
 try {
  await c.replaceTransportTrack?.(kind, track);
 } catch (error) {
  if (!c.stop) {
   if (track) c.stream.removeTrack(track);
   if (previous?.readyState === 'live') {
    if (track) setCapturedTrackEnabled(previous, track.enabled);
    c.stream.addTrack(previous);
    await c.replaceTransportTrack?.(kind, previous).catch(() => {});
   } else {
    await c.replaceTransportTrack?.(kind, null).catch(() => {});
    if (!c.stop) onLocal(new MediaStream(c.stream.getTracks()));
   }
  }
  if (track) stopCapturedTrack(track);
  if (c.stop && !keepPrevious && previous) stopCapturedTrack(previous);
  throw error;
 }
 if (!keepPrevious && previous) stopCapturedTrack(previous);
 if (c.stop) {
  if (track) stopCapturedTrack(track);
  return false;
 }
 if (kind === 'audio') c.trace?.('audio_track_replaced', {previous: !!previous, attached: !!track});
 onLocal(new MediaStream(c.stream.getTracks()));
 return true;
}

export function stopCall(c: Call) {
 if (c.stop) return;
 c.stop = true;
 c.stopTransport?.();
 c.stopInputWatch?.();
 c.stream
  .getTracks()
  .filter(track => track !== c.microphone && track !== c.micGain?.track)
  .forEach(stopCapturedTrack);
 if (c.presentationAudio) stopCapturedTrack(c.presentationAudio);
 c.presentationAudio = undefined;
 if (c.microphone) stopCapturedTrack(c.microphone);
 if (c.micGain) stopMicrophoneGain(c.micGain);
}

// Non-reactive resources and operation ownership; UI values live in VoiceStore.
export type VoiceRuntime = {
 call: Call | null;
 pending: AbortController | null;
 availabilityRevision: number;
 preferredMicVolume: number;
};
