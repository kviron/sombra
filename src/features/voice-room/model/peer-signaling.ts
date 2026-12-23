import {PeerConnection} from '../../../shared/lib/peer-connection/index.ts';
import {preferH264, videoCodecPolicy} from './presentation-codec.ts';
import type {VoiceSignalPayload} from '@/shared/types';
import type {TrackKind} from './voice-call';

const MAX_RETRIES = 3;
const ANSWER_TIMEOUT_MS = 15_000;
const ICE_VERSION = 2;
const BATCH_SIZE = 16;

// One sender per SDP exchange. Its queue cannot leak into the next ICE generation.
function candidateSender(
 signal: (payload: VoiceSignalPayload) => Promise<unknown>,
 supportsBatch: () => boolean,
 retryable: (error: unknown) => boolean,
 onError: (error: unknown) => void
) {
 const queue: RTCIceCandidateInit[] = [];
 let announced = false,
  sending = false,
  closed = false;
 let timer: ReturnType<typeof setTimeout> | undefined;
 let pending: VoiceSignalPayload | undefined;
 let attempts = 0;
 async function flush() {
  timer = undefined;
  if (sending || !announced || closed) return;
  sending = true;
  while (queue.length && !closed) {
   pending ??= supportsBatch() ? {candidates: queue.slice(0, BATCH_SIZE)} : {candidate: queue[0]};
   try {
    await signal(pending);
   } catch (error) {
    if (closed) break;
    if (retryable(error) && attempts < MAX_RETRIES) {
     timer = setTimeout(flush, 250 * 2 ** attempts++);
     break;
    }
    onError(error);
   }
   queue.splice(0, pending.candidates?.length ?? 1);
   pending = undefined;
   attempts = 0;
  }
  sending = false;
 }
 return {
  push(candidate: RTCIceCandidateInit) {
   queue.push(candidate);
   if (announced && !sending && !timer) timer = setTimeout(flush, supportsBatch() ? 30 : 0);
  },
  announce() {
   announced = true;
   void flush();
  },
  close() {
   closed = true;
   clearTimeout(timer);
   queue.length = 0;
  }
 };
}

export function peerConfiguration(iceServers: RTCIceServer[] | undefined, relay: boolean): RTCConfiguration {
 const hasTurn =
  Array.isArray(iceServers) &&
  iceServers.some(server => [server?.urls].flat().some(url => typeof url === 'string' && /^turns?:/i.test(url)));
 return {iceServers, iceTransportPolicy: relay && hasTurn ? 'relay' : 'all'};
}

type Options = {
 codecPolicy?: typeof videoCodecPolicy;
 onRemote?: (id: string, channel: RTCDataChannel | null) => void;
 stream: MediaStream;
 iceServers: RTCIceServer[];
 preferRelay: () => boolean;
 signal: (id: string, payload: VoiceSignalPayload) => Promise<unknown>;
 onConnection: (id: string, state: RTCPeerConnectionState | null) => void;
 onStream: (id: string, stream: MediaStream | null) => void;
 presentationAudio?: () => MediaStreamTrack | undefined;
 onPresentationStream?: (id: string, stream: MediaStream | null) => void;
 onSignalError: (error: unknown) => void;
 retryableSignalError: (error: unknown) => boolean;
 watch: (id: string, pc: RTCPeerConnection, stream: MediaStream, onLostReceiver: () => void) => void;
 forget: (id: string) => void;
 trace?: (id: string, event: string, data: Record<string, unknown>) => void;
};

// One link lives from the participant's arrival until departure, across connection replacements.
export function createPeerLink(client: string, id: string, options: Options) {
 const offerer = client < id;
 let peer: PeerConnection | undefined;
 let connectionId: string | undefined;
 let closed = false;
 let retries = 0;
 let timer: ReturnType<typeof setTimeout> | undefined;
 let answerTimer: ReturnType<typeof setTimeout> | undefined;
 let incoming: {candidate: RTCIceCandidateInit; connectionId?: string}[] = [];
 const retired = new Set<string>();
 let outgoing: ReturnType<typeof candidateSender> | undefined;
 let remoteIceVersion = 1;
 let iceRestart: 'idle' | 'requested' | 'in-progress' = 'idle';
 const configuration = () => peerConfiguration(options.iceServers, options.preferRelay());

 function beginExchange(generation?: string) {
  outgoing?.close();
  if (connectionId !== generation) rememberGeneration();
  connectionId = generation;
  outgoing = candidateSender(
   payload => options.signal(id, {...payload, connectionId: generation}),
   () => remoteIceVersion >= ICE_VERSION,
   options.retryableSignalError,
   options.onSignalError
  );
 }

 // A delayed offer must not replace a newer working link.
 function rememberGeneration() {
  if (!connectionId) return;
  retired.add(connectionId);
  if (retired.size > 32) retired.delete(retired.values().next().value!);
 }

 function retire(nextGeneration?: string) {
  clearTimeout(timer);
  clearTimeout(answerTimer);
  const previous = peer;
  peer = undefined;
  rememberGeneration();
  connectionId = undefined;
  incoming = nextGeneration ? incoming.filter(item => item.connectionId === nextGeneration) : [];
  outgoing?.close();
  outgoing = undefined;
  iceRestart = 'idle';
  if (!previous) return;
  options.onRemote?.(id, null);
  previous.close();
  options.forget(id);
  options.onStream(id, null);
  options.onPresentationStream?.(id, null);
  options.onConnection(id, null);
 }

 function send(connection: RTCPeerConnection, payload: VoiceSignalPayload) {
  void options.signal(id, payload).catch(error => {
   if (peer?.pc === connection) options.onSignalError(error);
  });
 }

 function recover(allowRestart = true) {
  if (closed || iceRestart === 'requested' || retries >= MAX_RETRIES) return;
  retries++;
  if (!offerer && peer && connectionId) {
   send(peer.pc, {restart: connectionId, ...((!allowRestart || iceRestart === 'in-progress') && {replace: true})});
   clearTimeout(timer);
   if (!closed) timer = setTimeout(recover, 4000);
  } else if (
   allowRestart &&
   offerer &&
   peer?.pc.remoteDescription &&
   peer.pc.signalingState === 'stable' &&
   remoteIceVersion >= ICE_VERSION &&
   iceRestart === 'idle'
  ) {
   iceRestart = 'requested';
  } else retire();
 }

 function failed(connection: RTCPeerConnection | undefined, error: unknown) {
  if (closed || peer?.pc !== connection) return;
  options.onConnection(id, 'failed');
  options.onSignalError(error);
  if (connection) recover(false);
  else retries++; // Construction failed. The next presence poll can retry this peer.
 }

 function open(generation?: string) {
  const link = new PeerConnection(
   configuration(),
   stream => {
    if (peer === link) options.onStream(id, stream);
   },
   options.onPresentationStream
    ? stream => {
       if (peer === link) options.onPresentationStream?.(id, stream);
      }
    : undefined
  );
  peer = link;
  const connection = link.pc;
  beginExchange(generation);
  if (options.onRemote) {
   const label = 'sombra-remote-v1';
   let bound = false;
   const bind = (channel: RTCDataChannel) => {
    if (peer?.pc !== connection || bound || channel.label !== label) {
     channel.close();
     return;
    }
    bound = true;
    channel.onopen = () => {
     if (peer?.pc === connection) options.onRemote?.(id, channel);
    };
    channel.onclose = () => {
     if (peer?.pc === connection) options.onRemote?.(id, null);
    };
   };
   if (offerer) bind(connection.createDataChannel(label));
   else connection.ondatachannel = event => bind(event.channel);
  }
  connection.onicecandidate = ({candidate}) => {
   if (!candidate || peer?.pc !== connection) return;
   outgoing?.push(candidate.toJSON());
  };
  connection.onconnectionstatechange = () => {
   if (peer?.pc !== connection) return;
   const state = connection.connectionState;
   options.onConnection(id, state);
   if (peer?.pc !== connection) return;
   clearTimeout(timer);
   if (state === 'connected') {
    retries = 0;
    if (connection.signalingState === 'stable' && iceRestart === 'in-progress') iceRestart = 'idle';
   }
   if (state === 'failed' || state === 'disconnected') timer = setTimeout(recover, state === 'failed' ? 1500 : 8000);
  };
  options.watch(id, connection, link.remote, () => {
   if (peer?.pc === connection && connection.signalingState === 'stable' && connection.connectionState === 'connected')
    recover(false);
  });
  return link;
 }

 async function sendDescription(connection: RTCPeerConnection, restartOf?: string) {
  const sender = outgoing;
  if (!connection.localDescription) {
   // A reserved video m-line must never hold up a voice-only offer/answer.
   // If the capability check is still cold, keep the browser's negotiated codecs.
   const preferHardware = await (options.codecPolicy ?? videoCodecPolicy).forFirstDescription(
    options.stream.getVideoTracks().length > 0
   );
   if (peer?.pc !== connection) return;
   if (preferHardware)
    for (const tr of connection.getTransceivers()) if (tr.receiver.track.kind === 'video') preferH264(tr);
  }
  if (peer?.pc !== connection) return;
  await connection.setLocalDescription();
  if (peer?.pc !== connection || !connection.localDescription) return;
  options.trace?.(id, 'local_description_applied', {type: connection.localDescription.type, iceRestart: !!restartOf});
  await options.signal(id, {
   description: connection.localDescription,
   connectionId,
   iceVersion: ICE_VERSION,
   ...(restartOf && {restartOf})
  });
  if (peer?.pc === connection && outgoing === sender) sender?.announce();
 }

 async function offer() {
  if (closed || !offerer || (peer && iceRestart !== 'requested') || retries > MAX_RETRIES) return;
  let connection = peer?.pc;
  try {
   let restartOf: string | undefined;
   if (connection) {
    iceRestart = 'in-progress';
    restartOf = connectionId;
    beginExchange(crypto.randomUUID());
    connection.setConfiguration(configuration());
    connection.restartIce();
    options.trace?.(id, 'ice_restart_requested', {});
   } else {
    const link = open(crypto.randomUUID());
    connection = link.pc;
    link.prepareOffer(options.stream, options.presentationAudio?.());
   }
   await sendDescription(connection, restartOf);
   if (peer?.pc !== connection || connection.signalingState !== 'have-local-offer') return;
   // Without an answer ICE may stay "new" forever and never fire the recovery handler.
   answerTimer = setTimeout(() => {
    if (retries < MAX_RETRIES) return recover(false);
    retries++;
    retire();
    options.onConnection(id, 'failed');
    options.onSignalError(new Error('Участник не ответил на запрос соединения.'));
   }, ANSWER_TIMEOUT_MS);
  } catch (error) {
   failed(connection, error);
  }
 }

 async function applyCandidate(link: PeerConnection, candidate: RTCIceCandidateInit) {
  try {
   await link.addCandidate(candidate);
  } catch (error) {
   if (peer === link) options.onSignalError(error);
  }
 }

 async function applyDescription(connection: RTCPeerConnection, description: RTCSessionDescriptionInit) {
  if (peer?.pc !== connection) return;
  await peer.setRemoteDescription(description);
  if (peer?.pc !== connection) return;
  options.trace?.(id, 'remote_description_applied', {type: description.type});
  if (description.type === 'answer') clearTimeout(answerTimer);
  const queued = incoming;
  incoming = [];
  for (const item of queued) {
   if (peer?.pc !== connection) return;
   if (item.connectionId === connectionId || (!item.connectionId && remoteIceVersion < ICE_VERSION))
    await applyCandidate(peer, item.candidate);
  }
  if (description.type !== 'offer' || peer?.pc !== connection) return;
  await peer.prepareAnswer(options.stream, options.presentationAudio);
  if (peer?.pc === connection) await sendDescription(connection);
 }

 async function receive({
  description,
  candidate,
  candidates,
  restart,
  replace,
  restartOf,
  iceVersion,
  connectionId: generation
 }: VoiceSignalPayload) {
  if (closed || (generation && retired.has(generation))) return;
  let connection = peer?.pc;
  try {
   if (restart) {
    if (offerer && connectionId === restart) recover(!replace);
    return;
   }
   if (description) {
    if (description.type === 'offer') {
     if (offerer) return;
     if (restartOf) {
      if (
       !connection ||
       restartOf !== connectionId ||
       !generation ||
       generation === connectionId ||
       connection.signalingState !== 'stable'
      )
       return;
      clearTimeout(timer);
      iceRestart = 'in-progress';
      beginExchange(generation);
      connection.setConfiguration(configuration());
     } else if (generation && generation !== connectionId && connection) {
      retire(generation);
      connection = undefined;
     }
     connection ??= open(generation).pc;
     if (!restartOf && connection.remoteDescription) beginExchange(generation);
    } else if (
     description.type !== 'answer' ||
     connection?.signalingState !== 'have-local-offer' ||
     (generation !== connectionId && (generation || iceRestart === 'in-progress'))
    )
     return;
    remoteIceVersion = iceVersion ?? 1;
    await applyDescription(connection, description);
    if (peer?.pc === connection && iceRestart === 'in-progress') {
     clearTimeout(timer);
     if (connection.connectionState === 'connected') iceRestart = 'idle';
     else timer = setTimeout(() => recover(false), 8000);
    }
   }
   if (peer?.pc !== connection || closed) return;
   // Only the answerer can get ICE for a future offer before its SDP.
   const future = !!generation && generation !== connectionId;
   if (future && offerer) return;
   if (connection && !generation && connectionId && remoteIceVersion >= ICE_VERSION) return;
   const batch = Array.isArray(candidates) ? candidates.slice(0, BATCH_SIZE) : [];
   for (const item of candidate ? [candidate] : batch) {
    if (closed || peer?.pc !== connection) return;
    if (!future && peer && connection?.remoteDescription && connection.signalingState !== 'have-local-offer')
     await applyCandidate(peer, item);
    else if (incoming.length < 256) incoming.push({candidate: item, connectionId: generation});
   }
  } catch (error) {
   failed(connection, error);
  }
 }

 async function replaceTrack(kind: TrackKind, track: MediaStreamTrack | null) {
  await peer?.replaceTrack(kind, track);
 }

 return {
  offer,
  receive,
  replaceTrack,
  async replacePresentationAudio(track: MediaStreamTrack | null) {
   await peer?.replacePresentationAudio(track);
  },
  close() {
   closed = true;
   retire();
  }
 };
}
