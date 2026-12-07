import type {Track, RemoteParticipant} from 'livekit-client';
import type {VoicePeer} from '@/shared/types';

export function liveKitRemoteTracks(
 peer: VoicePeer,
 participants: ReadonlyMap<string, RemoteParticipant>,
 sources: Pick<typeof Track.Source, 'Microphone' | 'Camera'>
) {
 const participant = participants.get(peer.client);
 const audio = participant?.getTrackPublication(sources.Microphone)?.track?.mediaStreamTrack;
 const camera = peer.kind === 'assistant' ? participant?.getTrackPublication(sources.Camera) : undefined;
 const video = camera && !camera.isMuted ? camera.track?.mediaStreamTrack : undefined;
 return {audio, video};
}
