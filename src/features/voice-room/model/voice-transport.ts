import {createJoinPollCadence} from './join-poll-cadence';
import {ApiConnectionError, sessionEpoch, stateEventsService} from '@/shared/api';
import {createVoicePollLoop} from './voice-poll-loop';
import type {VoiceAvailability, VoicePeer as Peer, VoicePoll, VoiceSignalPayload} from '@/shared/types';
import {signalingService} from './services/signaling-service';
import {createPeerStore} from './peer-store';
import {createVoicePresence} from './voice-presence';
import {createVoiceSampling} from './voice-transport-sampling';
import {createPeerLink} from './peer-signaling';
import {otherMembers} from './voice-peers';
import {playVoiceCue} from './voice-cues';
import type {Call} from './voice-call';
import type {MediaPreferences} from './voice-input';

type Options = {
 availability: () => VoiceAvailability;
 availabilityRevision: () => number;
 preferences: () => MediaPreferences;
 onPeers: (peers: Peer[]) => void;
 onStream: (id: string, stream: MediaStream | null) => void;
 onPresentationStream: (id: string, stream: MediaStream | null) => void;
 onConnection: (id: string, state: string | null) => void;
 onError: (error: unknown) => void;
 onSignalError: (error: unknown) => void;
 onPresenceDelay: (delayed: boolean) => void;
};
export function startVoiceTransport(
 c: Call,
 first: VoicePoll,
 {
  availability,
  availabilityRevision,
  preferences,
  onPeers,
  onStream,
  onPresentationStream,
  onConnection,
  onError,
  onSignalError,
  onPresenceDelay
 }: Options
) {
 const accountSession = sessionEpoch();
 const isCurrent = () => !c.stop && sessionEpoch() === accountSession;
 let cursor = first.cursor;
 const cadence = createJoinPollCadence(performance.now());
 const observePeers = (data: VoicePoll) =>
  cadence.update(
   data.peers.filter(p => p.client !== c.client).map(p => p.client),
   performance.now()
  );
 const presence = createVoicePresence(c, availability, onPresenceDelay, () => sessionEpoch() === accountSession);
 const signal = (target: string, payload: VoiceSignalPayload) =>
  isCurrent()
   ? signalingService.send({room: c.room, client: c.client, target, payload})
   : Promise.reject(new Error('Voice session ended'));
 const sampling = createVoiceSampling(c, availability, availabilityRevision);
 const renewAt = (ttl?: number) => (ttl && ttl > 0 ? Date.now() + ttl * 1000 * 0.8 : Infinity);
 let renewIceAt = renewAt(first.iceTtlSeconds);
 const options = {
  stream: c.stream,
  onRemote: c.onRemote,
  iceServers: first.iceServers,
  preferRelay: () => preferences().relay,
  signal,
  onStream,
  onConnection: (id: string, value: string | null) => {
   cadence.state(id, value);
   onConnection(id, value);
  },
  onSignalError,
  retryableSignalError: (error: unknown) => error instanceof ApiConnectionError,
  watch: sampling.watch,
  trace: c.tracePeer,
  forget: sampling.forget
 };
 const peers = createPeerStore(
  (id, presentationAudio) =>
   createPeerLink(
    c.client,
    id,
    presentationAudio
     ? {
        ...options,
        get iceServers() {
         return options.iceServers;
        },
        onPresentationStream,
        presentationAudio: () => c.presentationAudio
       }
     : options
   ),
  onSignalError
 );
 c.inspectTransport = sampling.inspect;
 c.iceServers = () => options.iceServers;
 const polling = createVoicePollLoop({
  poll,
  interval: presence.interval,
  normal: () => cadence.interval(performance.now()),
  isCurrent
 });
 const unsubscribe = stateEventsService.subscribeVoiceInvalidation(polling.wake);
 function clearLinks() {
  peers.clear();
  sampling.clear();
 }
 c.stopTransport = () => {
  presence.stop();
  unsubscribe();
  polling.stop();
  clearLinks();
 };
 c.replaceTransportTrack = peers.replaceTrack;
 c.replacePresentationAudio = peers.replacePresentationAudio;

 function updatePresence(peers: Peer[]) {
  onPeers(peers);
  const previous = c.members;
  const current = otherMembers(peers, c.client);
  c.members = current;
  if (!previous || availability().deaf) return;
  if ([...previous].some(user => !current.has(user))) void playVoiceCue('left', preferences().speaker);
  else if ([...current].some(user => !previous.has(user))) void playVoiceCue('joined', preferences().speaker);
 }

 async function poll() {
  if (!isCurrent()) return;
  try {
   const refreshIce = Date.now() >= renewIceAt;
   const result = await presence.poll(cursor, refreshIce);
   if (!result || !isCurrent()) return;
   const {data, readmitted} = result;
   if (readmitted) clearLinks();
   if (refreshIce || readmitted) {
    options.iceServers = data.iceServers;
    renewIceAt = renewAt(data.iceTtlSeconds);
   }
   const lastPoll = performance.now();
   updatePresence(data.peers);
   if (!isCurrent()) return;
   observePeers(data);
   peers.dispatch(c.client, data);
   cursor = data.cursor;
   sampling.sample(data.peers, lastPoll);
  } catch (error) {
   if (isCurrent()) onError(error);
  }
 }
 observePeers(first);
 peers.dispatch(c.client, first);
 polling.start();
}
