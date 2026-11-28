import {tauri, type McpRequest} from '@/shared/api/tauri';
import {mediaDevicesStore} from '@/shared/lib/media-devices';
import type {ChatState} from '@/shared/types';
import type {Voice} from '@/features/voice-room';
import {chatNavigationActions} from './chat-navigation';

function voiceRooms(state: ChatState) {
 return state.groups.flatMap(group =>
  group.channels
   .filter(channel => channel.kind === 'voice')
   .map(channel => ({id: channel.id, name: channel.name, groupId: group.id, groupName: group.name}))
 );
}

function voiceState(call: Voice) {
 const state = call.store.getState();
 const {mic, speaker, camera, noise, echo, relay, volume} = state.preferences;
 return {
  callId: call.inspection.callId(),
  roomId: state.room || null,
  busy: state.busy,
  muted: state.availability.muted || state.microphoneLost,
  deaf: state.availability.deaf,
  camera: state.camera,
  presenting: state.presenting,
  audioOnly: state.audioOnly,
  microphoneLost: state.microphoneLost,
  peerCount: state.peers.length,
  presenceDelayed: state.presenceDelayed,
  inputId: mic || null,
  outputId: speaker || null,
  cameraId: camera || null,
  noise,
  echo,
  preferRelay: relay,
  volume,
  micVolume: state.micVolume
 };
}

function currentCall(call: Voice, id: unknown) {
 if (!call.inspection.callId() || call.inspection.callId() !== id) throw new Error('stale_call');
 if (call.store.getState().busy) throw new Error('busy');
}

async function joinRoom(call: Voice, state: ChatState, roomId: unknown, signal: AbortSignal) {
 const room = voiceRooms(state).find(room => room.id === roomId);
 if (!room) throw new Error('room_unavailable');
 const current = call.store.getState();
 if (current.busy) throw new Error('busy');
 if (current.room === room.id) return voiceState(call);
 if (current.room) throw new Error('already_in_call');
 const cancel = () => call.leave();
 if (signal.aborted) throw new Error('disabled');
 signal.addEventListener('abort', cancel, {once: true});
 try {
  if (!(await call.join(room.id))) throw new Error('join_failed');
  if (signal.aborted) throw new Error('disabled');
  chatNavigationActions.openGroup(room.groupId, room.id);
  return voiceState(call);
 } finally {
  signal.removeEventListener('abort', cancel);
 }
}

async function setControls(
 call: Voice,
 args: McpRequest['arguments'],
 cameraGranted: (callId: string) => boolean,
 signal: AbortSignal
) {
 currentCall(call, args.callId);
 const current = call.store.getState();
 const camera = optionalBoolean(args.camera);
 if (camera !== undefined && camera !== current.camera) {
  if (current.audioOnly || current.presenting) throw new Error('camera_unavailable');
  const allowed = () => !camera || cameraGranted(string(args.callId));
  if (!allowed()) throw new Error('camera_permission_required');
  await call.toggleCamera(signal, allowed);
  if (signal.aborted) throw new Error('disabled');
  if (!allowed()) throw new Error('camera_permission_required');
  currentCall(call, args.callId);
  if (call.store.getState().camera !== camera) throw new Error('camera_change_failed');
 }
 const muted = optionalBoolean(args.muted);
 const deaf = optionalBoolean(args.deaf);
 call.setVoiceAvailability({
  ...(muted === undefined ? {} : {muted}),
  ...(deaf === undefined ? {} : {deaf})
 });
 return voiceState(call);
}

async function setAudioSetting(call: Voice, args: McpRequest['arguments'], signal: AbortSignal) {
 if (call.inspection.callId()) currentCall(call, args.callId);
 else if (args.callId != null) throw new Error('stale_call');
 if (call.store.getState().busy) throw new Error('busy');
 if (args.setting === 'noise') {
  if (args.value !== 'off' && args.value !== 'standard' && args.value !== 'enhanced')
   throw new Error('invalid_arguments');
  await call.savePreferences('noise', args.value, signal);
 } else if (args.setting === 'echo') {
  if (typeof args.value !== 'boolean') throw new Error('invalid_arguments');
  await call.savePreferences('echo', args.value, signal);
 } else if (args.setting === 'mic' || args.setting === 'speaker') {
  const kind = args.setting === 'mic' ? 'audioinput' : 'audiooutput';
  if (
   typeof args.value !== 'string' ||
   (args.value &&
    !mediaDevicesStore.getState().devices.some(device => device.kind === kind && device.deviceId === args.value))
  )
   throw new Error('device_unavailable');
  await call.savePreferences(args.setting, args.value, signal);
 } else throw new Error('invalid_arguments');
 if (signal.aborted) throw new Error('disabled');
 if (call.store.getState().preferences[args.setting] !== args.value) throw new Error('setting_change_failed');
 return voiceState(call);
}

const optionalBoolean = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const optionalNumber = (value: unknown) => (typeof value === 'number' ? value : undefined);
function string(value: unknown) {
 if (typeof value !== 'string') throw new Error('invalid_arguments');
 return value;
}

export async function runMcpVoiceTool(
 request: McpRequest,
 state: ChatState,
 call: Voice,
 cameraGranted: (callId: string) => boolean,
 signal: AbortSignal
) {
 if (signal.aborted) throw new Error('disabled');
 const args = request.arguments;
 switch (request.name) {
  case 'client_status':
   return {
    version: await tauri.appVersion(),
    signedIn: true,
    voice: voiceState(call)
   };
  case 'voice_list_rooms':
   return {rooms: voiceRooms(state)};
  case 'voice_get_state':
   return voiceState(call);
  case 'voice_list_devices': {
   const {devices, loaded, nativeContext} = mediaDevicesStore.getState();
   return {loaded, nativeContext, devices: devices.map(({deviceId, kind, label}) => ({id: deviceId, kind, label}))};
  }
  case 'voice_join':
   return joinRoom(call, state, args.roomId, signal);
  case 'voice_leave':
   if (!call.inspection.callId() && !call.store.getState().busy) return voiceState(call);
   currentCall(call, args.callId);
   call.leave();
   return voiceState(call);
  case 'voice_set_controls':
   return setControls(call, args, cameraGranted, signal);
  case 'voice_set_audio_setting':
   return setAudioSetting(call, args, signal);
  case 'voice_get_stats':
   return call.inspection.snapshot();
  case 'voice_ice_check':
   if (
    args.profile !== 'stun' &&
    args.profile !== 'turn_udp' &&
    args.profile !== 'turn_tcp' &&
    args.profile !== 'turn_tls'
   )
    throw new Error('invalid_arguments');
   return call.inspection.ice(args.profile, signal);
  case 'voice_probe_start':
   if (args.target !== 'active_call' && args.target !== 'next_join') throw new Error('invalid_arguments');
   return call.inspection.start(args.target, optionalNumber(args.durationSeconds));
  case 'voice_probe_read':
   return call.inspection.read(string(args.probeId), optionalNumber(args.cursor), optionalNumber(args.limit));
  case 'voice_probe_mark':
   return call.inspection.mark(string(args.probeId), string(args.event));
  case 'voice_probe_stop':
   return call.inspection.stop(string(args.probeId));
  default:
   throw new Error('unknown_tool');
 }
}
