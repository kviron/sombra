type TrackKind = 'audio' | 'video';

// Legacy candidates may omit usernameFragment but still include ufrag in the SDP attribute.
function matchesIceGeneration(candidate: RTCIceCandidateInit, sdp?: string) {
 const fragment = candidate.usernameFragment ?? candidate.candidate?.match(/\bufrag\s+(\S+)/)?.[1];
 if (!fragment || !sdp) return true;
 const fragments = sdp.match(/^a=ice-ufrag:\S+/gm);
 return !fragments || fragments.includes(`a=ice-ufrag:${fragment}`);
}

/** Один WebRTC-транспорт. Локальные дорожки остаются у владельца медиапотока. */
export class PeerConnection {
 readonly pc: RTCPeerConnection;
 readonly remote = new MediaStream();
 private readonly applied = new Set<string>();
 private closed = false;
 private shareReceiverCleanup?: () => void;
 private readonly onPresentationStream?: (stream: MediaStream | null) => void;

 constructor(
  configuration: RTCConfiguration,
  onStream: (stream: MediaStream) => void,
  onPresentationStream?: (stream: MediaStream | null) => void
 ) {
  this.onPresentationStream = onPresentationStream;
  this.pc = new RTCPeerConnection(configuration);
  this.pc.ontrack = ({track, transceiver}) => {
   if (this.closed) return;
   if (track.kind === 'audio' && transceiver) {
    const audio = this.audioTransceivers();
    const index = audio.findIndex(t => t === transceiver || t.receiver.track === track);
    if (index !== 0 && (this.onPresentationStream || index > 0)) {
     if (index === 1 && this.onPresentationStream) this.bindPresentation(track);
     return;
    }
   }
   for (const previous of this.remote.getTracks()) {
    if (previous.kind === track.kind && previous !== track) this.remote.removeTrack(previous);
   }
   this.remote.addTrack(track);
   onStream(this.remote);
  };
 }

 private audioTransceivers() {
  return this.pc.getTransceivers().filter(t => t.receiver.track.kind === 'audio');
 }

 private bindPresentation(track: MediaStreamTrack) {
  this.shareReceiverCleanup?.();
  const stream = new MediaStream();
  stream.addTrack(track);
  const update = () => {
   if (!this.closed) this.onPresentationStream?.(track.readyState === 'live' && !track.muted ? stream : null);
  };
  track.addEventListener('mute', update);
  track.addEventListener('unmute', update);
  track.addEventListener('ended', update);
  this.shareReceiverCleanup = () => {
   track.removeEventListener('mute', update);
   track.removeEventListener('unmute', update);
   track.removeEventListener('ended', update);
  };
  update();
 }

 prepareOffer(stream: MediaStream, share?: MediaStreamTrack) {
  this.pc.addTransceiver(stream.getAudioTracks()[0] ?? 'audio', {direction: 'sendrecv'});
  this.pc.addTransceiver(stream.getVideoTracks()[0] ?? 'video', {direction: 'sendrecv'});
  if (this.onPresentationStream) this.pc.addTransceiver(share ?? 'audio', {direction: 'sendrecv'});
 }

 async prepareAnswer(stream: MediaStream, share?: () => MediaStreamTrack | undefined) {
  let audio = 0;
  for (const transceiver of this.pc.getTransceivers()) {
   if (this.closed) return;
   transceiver.direction = 'sendrecv';
   const kind = transceiver.receiver.track.kind;
   if (kind === 'audio' && audio++ > 0) {
    const enabled = audio === 2 && !!this.onPresentationStream;
    transceiver.direction = enabled ? 'sendrecv' : 'inactive';
    await transceiver.sender.replaceTrack(enabled ? (share?.() ?? null) : null);
   } else await transceiver.sender.replaceTrack(stream.getTracks().find(track => track.kind === kind) ?? null);
  }
 }

 async replaceTrack(kind: TrackKind, track: MediaStreamTrack | null) {
  if (this.closed) return;
  const sender = this.pc.getTransceivers().find(t => t.receiver.track.kind === kind)?.sender;
  try {
   await sender?.replaceTrack(track);
  } catch (error) {
   if (!this.closed) throw error;
  }
 }

 async replacePresentationAudio(track: MediaStreamTrack | null) {
  if (this.closed || !this.onPresentationStream) return;
  await this.audioTransceivers()[1]?.sender.replaceTrack(track);
 }

 async setRemoteDescription(description: RTCSessionDescriptionInit) {
  await this.pc.setRemoteDescription(description);
  this.applied.clear();
 }

 async addCandidate(candidate: RTCIceCandidateInit) {
  if (this.closed || typeof candidate?.candidate !== 'string') return;
  if (candidate.sdpMid != null && typeof candidate.sdpMid !== 'string') return;
  if (candidate.sdpMLineIndex != null && (!Number.isInteger(candidate.sdpMLineIndex) || candidate.sdpMLineIndex < 0))
   return;
  if (candidate.usernameFragment != null && typeof candidate.usernameFragment !== 'string') return;
  if (!matchesIceGeneration(candidate, this.pc.remoteDescription?.sdp)) return;
  const key = JSON.stringify([
   candidate.candidate,
   candidate.sdpMid,
   candidate.sdpMLineIndex,
   candidate.usernameFragment
  ]);
  if (this.applied.has(key)) return;
  try {
   await this.pc.addIceCandidate(candidate);
   if (!this.closed) this.applied.add(key);
  } catch (error) {
   // A stale or invalid candidate must not invalidate the whole SDP exchange.
   if (!this.closed && !(error instanceof DOMException && error.name === 'OperationError')) throw error;
  }
 }

 close() {
  if (this.closed) return;
  this.closed = true;
  this.applied.clear();
  this.shareReceiverCleanup?.();
  this.onPresentationStream?.(null);
  this.pc.ontrack = null;
  this.pc.onicecandidate = null;
  this.pc.onconnectionstatechange = null;
  this.pc.ondatachannel = null;
  this.pc.close();
 }
}
