import type {VoiceAvailability} from '@/shared/types';
import {recordDesktopDiagnostic} from '@/shared/api/diagnostics';
import {voiceService} from './services/voice-service';
import {captureTrack, mediaError} from './voice-capture';
import {setCapturedTrackEnabled, stopCapturedTrack, type MediaPreferences} from './voice-input';
import {stopCall, type Call, type VoiceRuntime} from './voice-call';
import {otherMembers} from './voice-peers';
import {playVoiceCue} from './voice-cues';
import {startVoiceTransport} from './voice-transport';
import {startLiveKitTransport} from './livekit-transport';
import {createVoiceMedia} from './voice-media';
import {selectVoiceAvailability} from './voice-selectors';
import {createVoiceStore} from './voice-store';
import {outgoingVideo} from './presentation-codec';
import {createVoiceProbe} from './voice-probe';

export function createVoiceSession(preferences: MediaPreferences) {
 const store = createVoiceStore(preferences);
 const runtime: VoiceRuntime = {
  call: null,
  pending: null,
  availabilityRevision: 0,
  preferredMicVolume: preferences.micVolume
 };
 const stateActions = store.getState().actions;
 const availability = () => selectVoiceAvailability(store.getState());
 const preferred = () => store.getState().preferences;
 const inspection = createVoiceProbe(() => runtime.call, store);
 const roomInspection = createVoiceProbe(() => runtime.call, store);
 const media = createVoiceMedia(store, runtime, (track, preferences, call) => {
  inspection.microphoneOpened(track, preferences, call);
  roomInspection.microphoneOpened(track, preferences, call);
 });

 async function presentationStats() {
  const c = runtime.call;
  if (!c?.presentation || c.stop || !c.inspectTransport || c.members?.size !== 1) return;
  const [peer] = await c.inspectTransport();
  if (c === runtime.call && c.presentation && peer?.stats) return outgoingVideo(peer.stats);
 }

 function finishCall(notify = true) {
  let server = Promise.resolve();
  const pending = runtime.pending;
  pending?.abort();
  runtime.pending = null;
  const c = runtime.call;
  runtime.call = null;
  if (c) {
   inspection.left(c);
   roomInspection.left(c);
   stopCall(c);
   if (notify)
    server = voiceService.leave({room: c.room, client: c.client}).then(
     () => {},
     () => {}
    );
   if (c.members) void playVoiceCue('left', preferred().speaker);
  } else if (pending) inspection.joinCancelled();
  stateActions.resetCall(runtime.preferredMicVolume);
  return server;
 }
 function leave() {
  void finishCall();
 }
 async function join(destination: string, withVideo = false, remoteUser?: string) {
  if (runtime.pending || runtime.call?.changingMedia) return false;
  leave();
  const operation = new AbortController();
  runtime.pending = operation;
  const {signal} = operation;
  stateActions.beginOperation();
  inspection.joinStarted();
  let acquired: MediaStream | null = null;
  try {
   if (!navigator.mediaDevices && withVideo) {
    recordDesktopDiagnostic('voice_output', 'input_device_failed');
    throw new Error('Для доступа к устройствам откройте приложение через HTTPS или localhost.');
   }
   const capture = (kind: 'audio' | 'video') => {
    const preferences = preferred();
    return captureTrack(kind, preferences, () => !signal.aborted, {
     signal,
     onMicrophoneOpened: track => inspection.microphoneOpened(track, preferences)
    });
   };
   let inputError: unknown;
   const microphone = await capture('audio').catch(error => {
    inputError = error;
    return undefined;
   });
   acquired = new MediaStream(microphone ? [microphone] : []);
   if (!signal.aborted) {
    if (microphone) inspection.trace('microphone_captured');
    else stateActions.setMicrophoneLost(true);
   }
   if (withVideo && !signal.aborted) acquired.addTrack(await capture('video'));
   if (signal.aborted) {
    acquired.getTracks().forEach(stopCapturedTrack);
    return false;
   }
   const c: Call = {
    room: destination,
    onRemote: remoteUser
     ? (id, channel) => {
        if (c.stop || runtime.call !== c) return;
        const previous = store.getState().remote;
        if (channel) store.setState({remote: {id, channel, user: remoteUser}});
        else if (previous?.id === id) store.setState({remote: undefined});
       }
     : undefined,
    client: crypto.randomUUID(),
    stream: acquired,
    stop: false,
    microphone
   };
   runtime.call = c;
   c.trace = (event, data) => {
    if (runtime.call !== c) return;
    if (event === 'camera_on' || event === 'camera_off') recordDesktopDiagnostic('voice_camera', event);
    inspection.traceCall(c, event, data);
    roomInspection.traceCall(c, event, data);
    if (event === 'audio_track_replaced' || event === 'audio_capture_replaced') {
     inspection.mediaChanged(c);
     roomInspection.mediaChanged(c);
    }
   };
   c.tracePeer = (peer, event, data) => {
    if (runtime.call === c) {
     inspection.tracePeer(peer, event, data);
     roomInspection.tracePeer(peer, event, data);
    }
   };
   inspection.bind(c);
   roomInspection.bind(c);
   if (microphone) {
    setCapturedTrackEnabled(microphone, !availability().muted && !availability().deaf);
    media.watchInput(c, microphone);
   } else media.watchMissingInput(c, inputError);
   const first = await voiceService.join({room: c.room, client: c.client, ...availability()});
   if (c.stop) {
    // Server admission may finish after cancellation; retire only the abandoned client.
    void voiceService.leave({room: c.room, client: c.client}).catch(() => {});
    return false;
   }
   c.presentationAudioSupported = first.peers.some(p => p.client === c.client && p.presentationAudio === true);
   inspection.trace('room_admitted');
   await media.applyMicVolume(c, runtime.preferredMicVolume).catch(() => {
    c.trace?.('microphone_gain_unavailable');
   });
   if (c.stop) return false;
   c.outgoingReady = true;
   if (microphone) c.trace('outgoing_audio_ready', {gainFactor: c.micGain?.gain.gain.value ?? 1});
   inspection.mediaChanged(c);
   c.members = otherMembers(first.peers, c.client);
   const callbacks = {
    availability,
    availabilityRevision: () => runtime.availabilityRevision,
    preferences: preferred,
    onAssistant: stateActions.setAssistant,
    onPresenceDelay: stateActions.setPresenceDelayed,
    onPeers: (incoming: typeof first.peers) => stateActions.setPeers(incoming, c.client),
    onStream: stateActions.setRemoteStream,
    onPresentationStream: stateActions.setPresentationStream,
    onConnection: stateActions.setConnection,
    onSignalError: (error: unknown) => {
     if (runtime.call === c) stateActions.setError(mediaError(error));
    },
    onError: (error: unknown) => {
     if (runtime.call !== c) return;
     leave();
     stateActions.setError(mediaError(error));
    }
   };
   if (first.liveKit) {
    c.audioOnly = true;
    for (const track of acquired.getVideoTracks()) {
     acquired.removeTrack(track);
     stopCapturedTrack(track);
    }
    const start = await startLiveKitTransport(c, {...first, liveKit: first.liveKit}, callbacks);
    if (c.stop || !start) return false;
    stateActions.connected(destination, acquired, false, [], c.client, true);
    start();
   } else {
    stateActions.connected(destination, acquired, withVideo, first.peers, c.client);
    if (withVideo) c.trace('camera_on');
    startVoiceTransport(c, first, callbacks);
   }
   return true;
  } catch (error) {
   acquired?.getTracks().forEach(stopCapturedTrack);
   if (!signal.aborted) {
    inspection.joinFailed();
    leave();
    stateActions.setError(mediaError(error));
   }
   return false;
  } finally {
   if (runtime.pending === operation) {
    runtime.pending = null;
    stateActions.finishOperation();
   }
  }
 }
 function applyAvailability(next: VoiceAvailability, previous: VoiceAvailability, source: 'ui' | 'mcp') {
  runtime.availabilityRevision++;
  const c = runtime.call;
  if (!c) return;
  const enabled = !next.muted && !next.deaf;
  if (c.microphone) setCapturedTrackEnabled(c.microphone, enabled);
  c.stream.getAudioTracks().forEach(track => {
   track.enabled = enabled;
  });
  c.setTransportMuted?.(!enabled);
  const current = store.getState().availability;
  if (previous.muted !== current.muted || previous.deaf !== current.deaf) {
   c.trace?.('voice_controls_changed', {
    source,
    microphoneMuted: current.muted,
    outputDeafened: current.deaf,
    outgoingAudioEnabled: enabled
   });
  }
 }
 function toggleMic() {
  if (store.getState().microphoneLost) {
   media.actions.savePreferences('mic', preferred().mic);
   return;
  }
  const {muted, deaf} = availability();
  const next = stateActions.toggleMic();
  if (runtime.call && !runtime.call.stop) {
   if (muted !== next.muted) recordDesktopDiagnostic('voice_output', next.muted ? 'mic_muted' : 'mic_unmuted');
   if (deaf) recordDesktopDiagnostic('voice_output', 'output_undeafened');
  }
  applyAvailability(next, {muted, deaf}, 'ui');
 }
 function toggleDeaf() {
  const previous = store.getState().availability;
  stateActions.toggleDeaf();
  if (runtime.call && !runtime.call.stop)
   recordDesktopDiagnostic('voice_output', previous.deaf ? 'output_undeafened' : 'output_deafened');
  applyAvailability(availability(), previous, 'ui');
 }
 function setVoiceAvailability(next: Partial<VoiceAvailability>) {
  const previous = store.getState().availability;
  const desired = {...previous, ...next};
  if (previous.muted === desired.muted && previous.deaf === desired.deaf) return;
  stateActions.setAvailability(desired);
  if (previous.muted !== desired.muted)
   recordDesktopDiagnostic('voice_output', desired.muted ? 'mic_muted' : 'mic_unmuted');
  if (previous.deaf !== desired.deaf)
   recordDesktopDiagnostic('voice_output', desired.deaf ? 'output_deafened' : 'output_undeafened');
  applyAvailability(availability(), previous, 'mcp');
 }
 async function controlAssistant(
  command:
   | {type: 'start'; requestId: string}
   | {type: 'stop'}
   | {type: 'listen'; enabled: boolean; holdSequence?: number}
   | {type: 'video-ready'}
   | {type: 'input'; requestId: string; text: string},
  expectedGeneration?: string
 ) {
  const c = runtime.call;
  const assistant = store.getState().assistant;
  if (!c?.audioOnly || c.stop || !assistant || assistant.generation !== expectedGeneration)
   throw new Error('Состояние Сомбры изменилось. Повторите действие.');
  const client = {room: c.room, client: c.client};
  if (command.type === 'start' && assistant.canStart) {
   await voiceService.assistantStart({...client, requestId: command.requestId});
   if (!c.stop) c.refreshAssistant?.();
   return;
  }
  if (!assistant.generation) throw new Error('Сомбра сейчас недоступна.');
  const session = {...client, generation: assistant.generation};
  if (command.type === 'stop' && assistant.canStop) await voiceService.assistantStop(session);
  else if (command.type === 'video-ready' && assistant.awaitingVideo) await voiceService.assistantVideoReady(session);
  else if (command.type === 'listen' && assistant.state === 'active')
   await voiceService.assistantListen({
    ...session,
    enabled: command.enabled,
    ...(command.holdSequence !== undefined && {holdSequence: command.holdSequence})
   });
  else if (command.type === 'input' && assistant.state === 'active')
   await voiceService.assistantInput({...session, requestId: command.requestId, text: command.text});
  else throw new Error('Действие сейчас недоступно.');
  if (!c.stop) c.refreshAssistant?.();
 }
 return {
  store,
  inspection,
  roomInspection,
  actions: {
   presentationStats,
   join,
   leave,
   finishCall,
   toggleMic,
   toggleDeaf,
   setVoiceAvailability,
   controlAssistant,
   ...media.actions
  }
 };
}
