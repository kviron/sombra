import type {VoiceAvailability, VoicePeer, VoicePoll} from '@/shared/types';
import {liveKitRemoteTracks} from './livekit-remote-tracks';
import {createLiveKitLocalAudio} from './livekit-local-audio';
import {createVoicePresence} from './voice-presence';
import type {Call} from './voice-call';
import type {StatsSource} from './voice-inspection';

type Options = {
 availability: () => VoiceAvailability;
 onAssistant: (assistant: VoicePoll['assistant']) => void;
 onPeers: (peers: VoicePeer[]) => void;
 onStream: (id: string, stream: MediaStream | null) => void;
 onConnection: (id: string, state: string | null) => void;
 onError: (error: unknown) => void;
 onPresenceDelay: (delayed: boolean) => void;
};

export async function startLiveKitTransport(
 call: Call,
 first: VoicePoll & {liveKit: NonNullable<VoicePoll['liveKit']>},
 {availability, onAssistant, onPeers, onStream, onConnection, onError, onPresenceDelay}: Options
) {
 const {Room, RoomEvent, Track, LocalAudioTrack} = await import('livekit-client');
 if (call.stop) return;
 const room = new Room();
 const streams = new Map<string, MediaStream>();
 let connectedPeers = new Set<string>();
 let snapshot: VoicePoll = first;
 let joined = false;
 let timer: ReturnType<typeof setTimeout> | undefined;
 const presence = createVoicePresence(call, availability, onPresenceDelay);

 call.stopTransport = () => {
  clearTimeout(timer);
  presence.stop();
  room.removeAllListeners();
  void room.disconnect(false).catch(() => {});
 };

 function sync() {
  if (call.stop || !joined) return;
  const participants = room.remoteParticipants;
  const peers = snapshot.peers.filter(peer => participants.has(peer.client));
  const authorized = new Set(peers.map(peer => peer.client));
  onPeers(peers);
  for (const id of connectedPeers) {
   if (authorized.has(id)) continue;
   streams.delete(id);
   onStream(id, null);
   onConnection(id, null);
  }
  connectedPeers = authorized;
  for (const peer of peers) {
   const id = peer.client;
   const {audio, video} = liveKitRemoteTracks(peer, participants, Track.Source);
   const previous = streams.get(id);
   if (previous?.getAudioTracks()[0] !== audio || previous?.getVideoTracks()[0] !== video) {
    const tracks = [audio, video].filter(track => track !== undefined);
    const stream = tracks.length ? new MediaStream(tracks) : null;
    if (stream) streams.set(id, stream);
    else streams.delete(id);
    onStream(id, stream);
   }
   onConnection(id, room.state === 'connected' ? 'connected' : 'connecting');
  }
 }

 room
  .on(RoomEvent.ParticipantConnected, sync)
  .on(RoomEvent.ParticipantDisconnected, sync)
  .on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
   if (track.kind === Track.Kind.Audio) call.tracePeer?.(participant.identity, 'livekit_audio_subscribed', {});
   sync();
   if (publication.source === Track.Source.Camera && !snapshot.peers.some(peer => peer.client === participant.identity))
    call.refreshAssistant?.();
  })
  .on(RoomEvent.TrackUnsubscribed, sync)
  .on(RoomEvent.TrackMuted, sync)
  .on(RoomEvent.TrackUnmuted, sync)
  .on(RoomEvent.ConnectionStateChanged, state => call.trace?.('livekit_connection_state', {state}))
  .on(RoomEvent.Reconnecting, () => {
   for (const id of connectedPeers) onConnection(id, 'connecting');
  })
  .on(RoomEvent.Reconnected, () => {
   call.setTransportMuted?.(availability().muted || availability().deaf);
   sync();
  })
  .on(RoomEvent.Disconnected, () => {
   if (joined && !call.stop) onError(new Error('Соединение LiveKit потеряно. Присоединитесь к комнате снова.'));
  });

 await room.connect(first.liveKit.url, first.liveKit.token);
 if (call.stop) {
  await room.disconnect(false).catch(() => {});
  return;
 }
 const audio = createLiveKitLocalAudio({
  stopped: () => call.stop,
  muted: () => {
   const state = availability();
   return state.muted || state.deaf;
  },
  publish: async (input: MediaStreamTrack) => {
   const local = new LocalAudioTrack(input, undefined, true);
   if (!input.enabled) await local.mute();
   if (call.stop) return local;
   await room.localParticipant.publishTrack(local, {source: Track.Source.Microphone, dtx: false});
   call.trace?.('livekit_audio_published');
   return local;
  },
  unpublish: local => room.localParticipant.unpublishTrack(local, false)
 });
 call.replaceTransportTrack = (kind, track) => (kind === 'audio' ? audio.replace(track) : Promise.resolve());
 call.setTransportMuted = () => {
  void audio.syncMute().catch(error => {
   if (!call.stop) onError(error);
  });
 };
 const input = call.stream.getAudioTracks()[0];
 if (input) await audio.replace(input);
 if (call.stop) return;
 call.inspectTransport = async () => {
  const state = {connection: room.state};
  const microphone = audio.publication;
  const inputs = [
   ...(microphone ? [{key: 'publisher', track: microphone}] : []),
   ...[...room.remoteParticipants].slice(0, 7).flatMap(([key, participant]) => {
    const track = participant.getTrackPublication(Track.Source.Microphone)?.track;
    return track ? [{key, track}] : [];
   })
  ];
  return Promise.all(
   inputs.map(async ({key, track}): Promise<StatsSource> => ({
    key,
    state,
    stats: await track.getRTCStatsReport().catch(() => undefined)
   }))
  );
 };
 let polling = false;
 let refreshPending = false;
 call.refreshAssistant = () => {
  clearTimeout(timer);
  if (polling) refreshPending = true;
  else void pollPresence();
 };
 async function pollPresence() {
  if (call.stop) return;
  polling = true;
  try {
   const result = await presence.poll(0);
   if (call.stop) return;
   if (result) {
    snapshot = result.data;
    onAssistant(snapshot.assistant);
    sync();
   }
  } catch (error) {
   if (!call.stop) onError(error);
  }
  polling = false;
  if (call.stop) return;
  const delay = refreshPending ? 0 : presence.interval(5000);
  refreshPending = false;
  timer = setTimeout(() => void pollPresence(), delay);
 }

 return () => {
  joined = true;
  onAssistant(snapshot.assistant);
  sync();
  timer = setTimeout(() => void pollPresence(), 5000);
 };
}
