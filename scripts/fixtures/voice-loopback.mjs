/* global AudioContext, document */
// Browser-only fixture. The runner substitutes only the backend; WebRTC is real.
import {ApiConnectionError} from '@/shared/api';
import {createElement as h, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useVoice} from '../../src/features/voice-room/model/use-voice';
import {createVoiceSession} from '../../src/features/voice-room/model/voice-session';
import {defaultMedia, readMedia} from '../../src/features/voice-room/model/voice-input';
import {useMediaPlayback} from '../../src/features/voice-room/model/use-media-playback';
import {useAudioDevices} from '../../src/features/voice-room/model/use-audio-devices';
import {selectMicrophones, selectSpeakers, watchMediaDevices} from '@/shared/lib/media-devices';

import {watchLoopbackSignals} from './voice-livekit-recovery.mjs';
import {desktopPresentation} from '../../src/features/voice-room/model/services/desktop-presentation';
import {checkAttendedConsent} from './voice-remote-consent.mjs';
import {joinTiming} from './voice-join-timing.mjs';
const timing = globalThis.measureJoin ? joinTiming() : undefined;
const recoverLocalSfu = globalThis.localSfuRecovery ? watchLoopbackSignals() : undefined;
const nativePc = globalThis.RTCPeerConnection;
const connections = [];
globalThis.RTCPeerConnection = class extends nativePc {
 constructor(config) {
  super(config);
  connections.push(this);
  if (timing) {
   this.addEventListener('icegatheringstatechange', () => timing.mark('firstGathering_' + this.iceGatheringState));
   this.addEventListener('iceconnectionstatechange', () => timing.mark('firstIce_' + this.iceConnectionState));
  }
 }
};
const peers = new Map(),
 signals = [];
const renewedTurn = {urls: 'turn:127.0.0.1:9', username: 'test', credential: 'renewed'};
const renewals = new Set();
const turnUrl = globalThis.voiceTestTurnUrl;
if (turnUrl) localStorage.setItem('mines-media', JSON.stringify({relay: true}));
function poll({client, after = 0}) {
 return {
  iceServers: [],
  peers: [...peers.values()],
  signals: signals.filter(s => s.target === client && s.id > after),
  cursor: signals.length
 };
}
globalThis.voiceTestBackend = {
 async join(p) {
  timing?.mark('firstAdmission');
  peers.set(p.client, {
   ...p,
   user: p.client,
   presentationAudio: !globalThis.legacyVoice && p.supportsPresentationAudio === true
  });
  if (turnUrl) return {...poll(p), iceServers: [{urls: turnUrl, username: 'sombra-test', credential: 'sombra-test'}]};
  return {...poll(p), iceTtlSeconds: 1};
 },
 poll: async p => {
  const data = poll(p);
  if (!p.refreshIce) return data;
  if (renewals.has(p.client)) throw new Error('TURN was refreshed again before expiry');
  renewals.add(p.client);
  return {...data, iceServers: [renewedTurn], iceTtlSeconds: 43200};
 },
 async signal({client: from, target, payload}) {
  if (payload.description) timing?.mark('sent_' + payload.description.type);
  signals.push({id: signals.length + 1, from, target, payload});
 },
 async leave({client}) {
  peers.delete(client);
 }
};
let wakeCount = 0,
 deliveredHints = 0,
 readyCount = 0,
 voiceReads = 0,
 joinRequests = 0,
 closeWake = () => {};
if (globalThis.rustP2p) {
 let wake;
 const listeners = new Set();
 globalThis.subscribeTestVoiceWake = fn => {
  listeners.add(fn);
  return () => listeners.delete(fn);
 };
 const fire = () => {
  for (const fn of listeners) fn();
 };
 function connect() {
  wake = new globalThis.EventSource('/events');
  wake.addEventListener('ready', () => {
   readyCount++;
   fire();
  });
  wake.addEventListener('voice-invalidate', event => {
   if (event.data !== '{}') throw new Error('Expected opaque voice invalidation');
   wakeCount++;
   if (globalThis.rustP2p === 'reconnect' && wakeCount === 1) {
    wake.close();
    setTimeout(connect, 100);
    return;
   }
   if (globalThis.rustP2p !== 'lost') {
    if (listeners.size) deliveredHints++;
    fire();
   }
  });
 }
 connect();
 closeWake = () => wake.close();
}
if (globalThis.voiceLiveKitTest || globalThis.rustP2p) {
 // The SFU already routes audio through the server, even when the P2P preference is enabled.
 if (globalThis.voiceLiveKitTest) localStorage.setItem('mines-media', JSON.stringify({relay: true}));
 const send = op => async params => {
  if (op === 'voice_poll') voiceReads++;
  if (op === 'voice_join') {
   joinRequests++;
   timing?.mark('firstAdmissionRequest');
  }
  if (params.payload?.description) timing?.mark('sent_' + params.payload.description.type);
  const response = await fetch('/voice', {method: 'POST', body: JSON.stringify({...params, op})});
  const result = await response.json();
  if (!response.ok || !result.data) throw new Error(result.error || 'Voice request failed');
  return result.data;
 };
 globalThis.voiceTestBackend = {
  join: send('voice_join'),
  poll: send('voice_poll'),
  leave: send('voice_leave'),
  signal: globalThis.rustP2p
   ? send('voice_signal')
   : () => {
      throw new Error('LiveKit used P2P signaling');
     }
 };
}
const audio = new AudioContext(),
 calls = [],
 inputs = [],
 inputTracks = [];
let initialProbe;
let codecProbes = 0;
const probe = globalThis.VideoEncoder?.isConfigSupported;
if (probe)
 globalThis.VideoEncoder.isConfigSupported = function (config) {
  codecProbes++;
  return probe.call(this, config);
 };
let cameraRequests = 0,
 displayRequests = 0;
navigator.mediaDevices.getDisplayMedia = async constraints => {
 displayRequests++;
 const canvas = document.createElement('canvas');
 canvas.width = canvas.height = 32;
 const ctx = canvas.getContext('2d');
 const draw = () => {
  ctx.fillStyle = ctx.fillStyle === '#ffffff' ? '#ff0000' : '#ffffff';
  ctx.fillRect(0, 0, 32, 32);
 };
 draw();
 const stream = canvas.captureStream(10);
 const track = stream.getVideoTracks()[0];
 const settings = track.getSettings.bind(track);
 track.getSettings = () => ({...settings(), displaySurface: constraints.video.displaySurface});
 const interval = setInterval(() => {
  if (track.readyState === 'ended') clearInterval(interval);
  else draw();
 }, 90);
 return stream;
};
async function assertAudioOnlyStart() {
 if (calls.length !== 2 || connections.length < 2 || calls.some(call => !call.local?.getAudioTracks().length))
  throw new Error('Missing active audio controls');
 const reports = await Promise.all(connections.map(pc => pc.getStats()));
 let frames = 0,
  bytes = 0,
  packets = 0;
 for (const report of reports)
  for (const e of report.values()) {
   if (e.type === 'outbound-rtp' && (e.kind === 'video' || e.mediaType === 'video')) {
    frames += e.framesEncoded ?? 0;
    bytes += e.bytesSent ?? 0;
    packets += e.packetsSent ?? 0;
   }
  }
 const liveVideoSenders = connections.flatMap(pc => pc.getSenders()).filter(s => s.track?.kind === 'video').length;
 if (
  codecProbes ||
  cameraRequests ||
  displayRequests ||
  liveVideoSenders ||
  frames ||
  bytes ||
  // Chromium may count header-only RTP on a reserved sender; no video payload or frames are allowed.
  calls.some(call => call.local.getVideoTracks().length)
 )
  throw new Error(
   'Unexpected audio-only evidence: ' +
    JSON.stringify({codecProbes, cameraRequests, displayRequests, liveVideoSenders, frames, bytes, packets})
  );
 return {
  codecProbes,
  cameraRequests,
  displayRequests,
  liveVideoSenders,
  encodedVideoFrames: frames,
  videoRtpPackets: packets,
  videoRtpBytes: bytes
 };
}
navigator.mediaDevices.getUserMedia = async constraints => {
 if (constraints?.video) cameraRequests++;
 if (constraints?.video && !constraints.audio) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  canvas.getContext('2d').fillRect(0, 0, 16, 16);
  return canvas.captureStream(5);
 }
 await audio.resume();
 const tone = audio.createOscillator(),
  out = audio.createMediaStreamDestination(),
  gain = audio.createGain();
 tone.frequency.value = inputs.length ? 880 : 440;
 tone.connect(gain).connect(out);
 tone.start();
 inputs.push(gain);
 inputTracks.push(out.stream.getAudioTracks()[0]);
 timing?.mark(inputs.length === 1 ? 'firstMic' : 'bothMics');
 return out.stream;
};
const outputVolume = [];
function Output({stream, speaker, muted, onPlayback, id}) {
 const [volume, setVolume] = useState(100);
 outputVolume[id] = setVolume;
 const {attach} = useMediaPlayback({stream, volume, speaker, audioOnly: true});
 return h('audio', {
  ref: attach,
  autoPlay: true,
  muted,
  onPlaying: event => onPlayback('playing', event.currentTarget),
  onPause: event => onPlayback('stopped', event.currentTarget)
 });
}
function VideoTile({stream}) {
 const {attach} = useMediaPlayback({stream, volume: 0, audioOnly: false});
 return h('video', {ref: attach, muted: true, autoPlay: true});
}
let openMessages;
function Client({id}) {
 const [inMessages, setInMessages] = useState(false);
 if (id === 1) openMessages = () => setInMessages(true);
 const voice = useVoice();
 calls[id] = voice;
 useEffect(() => {
  if (id === 0 && !turnUrl && !globalThis.voiceLiveKitTest)
   initialProbe = voice.inspection.start('next_join', 25).probeId;
  timing?.begin();
  void voice.join('loopback');
 }, []);
 const [peer, stream] = Object.entries(voice.streams)[0] ?? [];
 return h(
  'section',
  {id: 'client' + id},
  stream?.getAudioTracks().length
   ? h(Output, {
      stream,
      id,
      speaker: voice.speakerOutput,
      muted: voice.deaf,
      onPlayback: (phase, element) => voice.inspection.playback(peer, phase, element)
     })
   : null,
  id === 1 && !inMessages && stream?.getVideoTracks().length ? h(VideoTile, {stream}) : null
 );
}
const root = createRoot(document.body.appendChild(document.createElement('div')));
root.render(h('div', {}, h(Client, {id: 0}), h(Client, {id: 1})));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, message, tries = 100) {
 for (let i = 0; i < tries; i++) {
  if (predicate()) return;
  await delay(20);
 }
 throw new Error(message);
}
async function checkInitialVoiceProbe() {
 const inspection = calls[0].inspection;
 const timeline = () => inspection.read(initialProbe, 0, 100).entries;
 await until(
  () =>
   timeline().some(
    ({event, data}) =>
     event === 'sample' &&
     data.levels.inputRms > 0.01 &&
     data.processing.outgoingGainFactor === 2 &&
     data.levels.outgoingRms / data.levels.inputRms > 1.75 &&
     data.levels.outgoingRms / data.levels.inputRms < 2.25 &&
     data.sources.some(
      source =>
       source.route &&
       source.audio.some(audio => audio.type === 'outbound-rtp' && audio.window.packetsSent > 0) &&
       source.audio.some(audio => audio.type === 'inbound-rtp' && audio.window.packetsReceived > 0)
     )
   ),
  'The armed voice probe did not measure input level, selected route and both RTP directions',
  200
 );
 const beforeCamera = calls[0].store.getState().local.getAudioTracks()[0];
 const output = document.querySelector('#client1 audio');
 const input = output.srcObject;
 await calls[0].toggleCamera();
 await until(() => document.querySelector('#client1 video')?.srcObject, 'Remote camera tile missing');
 const video = document.querySelector('#client1 video');
 if (video.srcObject.getAudioTracks().length || !video.srcObject.getVideoTracks().length)
  throw new Error('Camera tile must receive video only');
 openMessages();
 await until(() => !video.isConnected, 'Camera tile stayed mounted in messages');
 if (output.paused || output.srcObject !== input) throw new Error('Leaving the stage interrupted remote audio');
 // Simulate a player pause without a new receiver unmute event.
 output.pause();
 const pausedAt = output.currentTime;
 await until(() => !output.paused && output.currentTime > pausedAt, 'Remote audio stayed paused in messages');
 if (video.srcObject) throw new Error('Unmounted tile retained its stream');
 await calls[0].toggleCamera();
 calls[0].toggleMic();
 calls[0].setVoiceAvailability({muted: false, deaf: true});
 calls[0].setVoiceAvailability({muted: false, deaf: true});
 calls[0].toggleDeaf();
 calls[0].setMicVolume(90);
 calls[0].savePreferences('volume', 80);
 calls[0].savePreferences('volume', 100);
 calls[0].setMicVolume(100);
 if (calls[0].store.getState().local.getAudioTracks()[0] !== beforeCamera)
  throw new Error('Toggling camera replaced the audio sender');
 const entries = timeline();
 const controls = entries.filter(entry => entry.event === 'voice_controls_changed').map(entry => entry.data);
 if (
  controls.length !== 3 ||
  !controls[0].microphoneMuted ||
  controls[0].outgoingAudioEnabled ||
  controls[1].source !== 'mcp' ||
  controls[1].microphoneMuted ||
  !controls[1].outputDeafened ||
  controls[1].outgoingAudioEnabled ||
  !controls[2].outgoingAudioEnabled
 )
  throw new Error('Voice timeline did not report applied control changes from UI and MCP');
 for (const name of ['microphone_volume_changed', 'output_volume_changed']) {
  if (!entries.some(entry => entry.event === name)) throw new Error('Missing ' + name);
 }
 const event = name => entries.find(entry => entry.event === name);
 const point = (name, stage) => entries.find(entry => entry.event === name && entry.data?.stage === stage);
 if (!(
  event('join_started')?.seq < event('microphone_opened')?.seq &&
  event('microphone_opened')?.seq < point('audio_first_frame', 'capture')?.seq &&
  point('audio_first_frame', 'capture')?.seq < point('audio_first_signal', 'capture')?.seq
 ))
  throw new Error('Voice probe missed the start of microphone capture');
 for (const stage of ['post_noise', 'outgoing']) {
  if (!point('audio_first_signal', stage)) throw new Error('Missing level for ' + stage);
 }
 for (const name of [
  'local_description_applied',
  'remote_description_applied',
  'ice_state',
  'inbound_first_packets',
  'inbound_first_audio_energy',
  'playback_started'
 ]) {
  if (!event(name)?.data?.slot) throw new Error('Missing peer timeline event ' + name);
 }
 if (event('inbound_first_packets').data.slot !== event('playback_started').data.slot)
  throw new Error('Playback events did not share the inbound RTP slot');
 if (!(
  event('audio_track_replaced')?.seq < event('camera_on')?.seq && event('camera_on')?.seq < event('camera_off')?.seq
 ))
  throw new Error('Camera and audio track changes were missing from the same timeline');
 inspection.stop(initialProbe);
}
async function checkDeviceMenus() {
 const media = navigator.mediaDevices;
 const original = media.enumerateDevices;
 const prototype = globalThis.HTMLMediaElement.prototype;
 const originalSetSinkId = prototype.setSinkId;
 const outputs = [];
 prototype.setSinkId = async function (id) {
  if (this.closest('#client0')) outputs.push(id);
 };
 let reads = 0;
 let devices = [
  {kind: 'audioinput', deviceId: 'mic', label: 'USB'},
  {kind: 'audiooutput', deviceId: 'speaker', label: 'Headphones'}
 ];
 media.enumerateDevices = async () => {
  reads++;
  return devices;
 };
 const stop = watchMediaDevices();
 const host = document.createElement('div');
 const menus = createRoot(host);
 function Menu({select}) {
  const {devices} = useAudioDevices(true, select);
  return h('span', {}, devices.map(device => device.label).join(' '));
 }
 try {
  const open = () =>
   menus.render(h('div', {}, h(Menu, {select: selectMicrophones}), h(Menu, {select: selectSpeakers})));
  open();
  await until(() => host.textContent === 'USBHeadphones', 'Menus did not share the initial device list');
  const initialReads = reads;
  menus.render(null);
  await until(() => !host.textContent, 'Device menus did not close');
  open();
  await until(() => host.textContent === 'USBHeadphones', 'Reopened menus lost the device list');
  if (reads !== initialReads) throw new Error('Reopening a device menu queried hardware');
  const savedDevices = devices;
  calls[0].savePreferences('speaker', 'speaker');
  await until(() => outputs.at(-1) === 'speaker', 'Call did not apply the selected speaker');
  devices = devices.slice(0, 1);
  media.dispatchEvent(new Event('devicechange'));
  await until(() => outputs.at(-1) === '', 'Call did not fall back to the system audio output');
  if (calls[0].preferences.speaker !== 'speaker') throw new Error('Device removal overwrote the saved speaker');
  devices = savedDevices;
  media.dispatchEvent(new Event('devicechange'));
  await until(() => outputs.at(-1) === 'speaker', 'Call did not restore the saved speaker');
  devices = devices.slice(1);
  media.dispatchEvent(new Event('devicechange'));
  await until(() => host.textContent === 'Headphones', 'Device removal did not reach the open menus');
 } finally {
  calls[0].savePreferences('speaker', '');
  prototype.setSinkId = originalSetSinkId;
  menus.unmount();
  stop();
  media.enumerateDevices = original;
 }
}
async function checkShareAudio() {
 const capture = desktopPresentation.captureWithAudio;
 const mic = calls[0].local.getAudioTracks()[0];
 const tone = audio.createOscillator(),
  sink = audio.createMediaStreamDestination();
 tone.frequency.value = 1320;
 tone.connect(sink);
 tone.start();
 const share = sink.stream.getAudioTracks()[0];
 let meter, src, remoteOutput;
 desktopPresentation.captureWithAudio = async () => ({
  audio: share,
  video: (await navigator.mediaDevices.getDisplayMedia({video: {displaySurface: 'monitor'}})).getVideoTracks()[0]
 });
 try {
  if (!(await calls[0].startPresentation({type: 'desktop', sourceId: 'monitor:fixture', withAudio: true})))
   throw new Error('Separate synthetic share failed: ' + calls[0].store.getState().error);
  await until(
   () => Object.values(calls[1].store.getState().presentationStreams).some(s => s.getAudioTracks().length),
   'Share stream missing'
  );
  const stream = Object.values(calls[1].store.getState().presentationStreams)[0];
  if (Object.values(calls[1].streams).some(s => s.getAudioTracks().some(t => stream.getAudioTracks().includes(t))))
   throw new Error('Share confused with mic');
  remoteOutput = document.createElement('audio');
  remoteOutput.srcObject = stream;
  document.body.append(remoteOutput);
  await remoteOutput.play();
  src = audio.createMediaStreamSource(stream);
  meter = audio.createAnalyser();
  src.connect(meter);
  const hasTone = () => {
   const bins = new Float32Array(meter.frequencyBinCount);
   meter.getFloatFrequencyData(bins);
   const peak = Math.max(...bins);
   return peak > -60 && Math.abs(1320 - (bins.indexOf(peak) * audio.sampleRate) / meter.fftSize) < 35;
  };
  await until(hasTone, 'Distinct presentation tone never reached receiver');
  calls[0].toggleMic();
  await delay(350);
  if (!hasTone() || mic.enabled) throw new Error('Share muted with microphone or microphone failed to mute');
  calls[0].toggleMic();
  await calls[0].stopPresentation();
  if (share.readyState !== 'ended' || calls[0].local.getAudioTracks()[0] !== mic)
   throw new Error('Presentation left capture live or replaced mic');
 } finally {
  desktopPresentation.captureWithAudio = capture;
  tone.stop();
  tone.disconnect();
  src?.disconnect();
  meter?.disconnect();
  if (remoteOutput) {
   remoteOutput.pause();
   remoteOutput.srcObject = null;
   remoteOutput.remove();
  }
  if (share.readyState !== 'ended') share.stop();
 }
}
async function checkMediaControls() {
 const original = calls[0].local.getAudioTracks()[0];
 const originalInput = inputTracks.at(-1);
 const createSource = AudioContext.prototype.createMediaStreamSource;
 let rejected = false;
 AudioContext.prototype.createMediaStreamSource = function (stream) {
  if (!rejected && stream.getAudioTracks()[0] === inputTracks.at(-1)) {
   rejected = true;
   throw new Error('Test replacement failure');
  }
  return createSource.call(this, stream);
 };
 try {
  calls[0].savePreferences('mic', 'failed-device');
  await until(() => !calls[0].store.getState().busy, 'Track replacement did not settle');
  const state = calls[0].store.getState();
  if (
   !rejected ||
   !state.error ||
   state.preferences.mic ||
   state.local.getAudioTracks()[0] !== original ||
   original.readyState !== 'live' ||
   originalInput.readyState !== 'live'
  )
   throw new Error('Failed device replacement did not restore the original microphone');
 } finally {
  AudioContext.prototype.createMediaStreamSource = createSource;
 }
 calls[0].toggleMic();
 if (original.enabled || calls[1].store.getState().availability.muted)
  throw new Error('Mute did not stay within its session');
 calls[0].setMicVolume(50);
 if (readMedia().micVolume !== 50) throw new Error('Microphone gain was not saved');
 await until(() => !calls[0].store.getState().busy, 'Microphone gain did not settle');
 const gained = calls[0].store.getState().local.getAudioTracks()[0];
 if (gained !== original || gained.enabled || calls[0].store.getState().micVolume !== 50)
  throw new Error('Microphone gain lost the muted state');
 calls[0].savePreferences('mic', 'replacement');
 await until(() => !calls[0].store.getState().busy, 'Device change did not settle');
 if (originalInput.readyState !== 'ended' || calls[0].store.getState().preferences.mic !== 'replacement')
  throw new Error('Device change did not replace the microphone');
 calls[0].toggleMic();
 calls[0].toggleDeaf();
 calls[0].toggleDeaf();
 if (!gained.enabled || calls[0].store.getState().availability.deaf)
  throw new Error('Unmute/deafen controls lost the active microphone');
}
async function checkRecovery() {
 const backend = globalThis.voiceTestBackend;
 const third = createVoiceSession(defaultMedia);
 try {
  await third.actions.join('loopback');
  await until(
   () => connections.filter(pc => pc.connectionState === 'connected').length === 6,
   'Third client did not connect',
   400
  );
  const stable = connections.filter(pc => pc.connectionState === 'connected');
  const broken = stable.find(pc => pc.remoteDescription?.type === 'offer');
  const originalOffer = broken.remoteDescription.sdp;
  const ufrag = sdp => /^a=ice-ufrag:(.+)$/m.exec(sdp)?.[1];
  const pair = stable.filter(pc => pc === broken || ufrag(pc.localDescription.sdp) === ufrag(originalOffer));
  if (pair.length !== 2) throw new Error('Could not identify the P2P pair');
  await until(() => renewals.size === 3, 'TURN was not refreshed during the call');
  Object.defineProperty(broken, 'connectionState', {get: () => 'failed', configurable: true});
  broken.dispatchEvent(new Event('connectionstatechange'));
  await until(
   () =>
    pair.every(pc => pc.signalingState === 'stable') && ufrag(broken.remoteDescription.sdp) !== ufrag(originalOffer),
   'Answerer did not negotiate fresh ICE credentials',
   500
  );
  delete broken.connectionState;
  await until(() => stable.every(pc => pc.connectionState === 'connected'), 'ICE restart lost a connection');
  if (pair.some(pc => !pc.getConfiguration().iceServers.some(server => server.credential === renewedTurn.credential)))
   throw new Error('ICE restart used the old TURN configuration');
  if (connections.some(pc => !stable.includes(pc) && pc.signalingState !== 'closed'))
   throw new Error('ICE restart replaced a connection');
  const probes = pair.map(pc => {
   const receiver = pc.getReceivers().find(r => r.track.kind === 'audio');
   const source = audio.createMediaStreamSource(new globalThis.MediaStream([receiver.track]));
   const analyser = audio.createAnalyser();
   source.connect(analyser);
   return {source, analyser};
  });
  try {
   await until(
    () =>
     probes.every(({analyser}) => {
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const peak = Math.max(...bins);
      const hz = (bins.indexOf(peak) * audio.sampleRate) / analyser.fftSize;
      return peak > -70 && [440, 880].some(tone => Math.abs(hz - tone) < 35);
     }),
    'Restored link did not receive the test tone in both directions',
    200
   );
  } finally {
   probes.forEach(({source}) => source.disconnect());
  }
  let restartRejected = false;
  globalThis.voiceTestBackend = {
   ...backend,
   async signal(p) {
    if (p.payload.restartOf && !restartRejected) {
     restartRejected = true;
     throw new Error('Test restart offer delivery failure');
    }
    return backend.signal(p);
   }
  };
  const offerer = pair.find(pc => pc.localDescription.type === 'offer');
  Object.defineProperty(offerer, 'connectionState', {get: () => 'failed', configurable: true});
  offerer.dispatchEvent(new Event('connectionstatechange'));
  await until(
   () =>
    restartRejected &&
    pair.every(pc => pc.signalingState === 'closed') &&
    connections.filter(pc => pc.connectionState === 'connected').length === 6,
   'Failed ICE restart did not replace the pair',
   500
  );
  if (stable.filter(pc => pc.signalingState !== 'closed').length !== 4)
   throw new Error('Fallback disturbed another peer');
  let rejected = false;
  const target = 'zz-departed';
  globalThis.voiceTestBackend = {
   ...backend,
   async poll(p) {
    const result = await backend.poll(p);
    if (!rejected) result.peers.push({client: target, user: target});
    return result;
   },
   async signal(p) {
    if (p.target === target) {
     if (p.payload.description) rejected = true;
     throw new Error('Peer left');
    }
    return backend.signal(p);
   }
  };
  await until(() => rejected, 'No signal sent to departed peer');
  await delay(1100);
  if (peers.size !== 3 || connections.filter(pc => pc.connectionState === 'connected').length !== 6)
   throw new Error('Departure disrupted other participants');
 } finally {
  globalThis.voiceTestBackend = backend;
  third.actions.leave();
 }
}
async function checkListenerJoin() {
 const capture = navigator.mediaDevices.getUserMedia;
 navigator.mediaDevices.getUserMedia = async () => {
  throw new DOMException('', 'OverconstrainedError');
 };
 try {
  if (!(await calls[1].join('loopback'))) throw new Error('Missing input blocked admission');
 } finally {
  navigator.mediaDevices.getUserMedia = capture;
 }
 const id = calls[1].inspection.callId();
 await until(() => calls[1].microphoneLost && calls[1].muted && !calls[1].deaf, 'Listener was not muted');
 if (calls[1].local.getAudioTracks().length || (!globalThis.voiceLiveKitTest && !peers.get(id)?.muted))
  throw new Error('Listener advertised a microphone');
 async function expectSignal(client) {
  const playback = () => document.querySelector('#client' + client + ' audio');
  await until(() => playback()?.currentTime > 0, 'No remote playback', 300);
  const source = audio.createMediaStreamSource(playback().srcObject);
  const analyser = audio.createAnalyser();
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  try {
   await until(
    () => {
     analyser.getFloatTimeDomainData(samples);
     return samples.some(value => Math.abs(value) > 0.01);
    },
    'No audio signal at client ' + client,
    300
   );
  } finally {
   source.disconnect();
  }
 }
 await expectSignal(1);
 await calls[1].savePreferences('mic', 'working-input');
 await until(
  () => !calls[1].microphoneLost && !calls[1].muted && calls[1].local.getAudioTracks()[0]?.enabled,
  'Selecting a microphone did not enable audio'
 );
 await expectSignal(0);
 if (calls[1].inspection.callId() !== id) throw new Error('Selecting a microphone restarted the call');
}
async function checkLostMicrophone() {
 const call = calls[0];
 const mic = inputTracks[0];
 mic.stop();
 mic.dispatchEvent(new Event('ended'));
 await until(() => calls[0].microphoneLost && calls[0].muted, 'Lost input still shown as active');
 call.toggleMic();
 await until(() => !calls[0].microphoneLost && !calls[0].busy, 'Could not reacquire the same microphone');
 if (!calls[0].room || calls[0].muted || calls[0].local.getAudioTracks()[0].readyState !== 'live')
  throw new Error('Microphone recovery lost the call or mute state');
}
async function checkDeviceReturn() {
 const session = createVoiceSession(defaultMedia);
 const capture = navigator.mediaDevices.getUserMedia;
 try {
  navigator.mediaDevices.getUserMedia = async () => {
   throw new DOMException('Missing input', 'NotFoundError');
  };
  if (!(await session.actions.join('device-return'))) throw new Error('Missing microphone blocked join');
  const client = session.inspection.callId();
  session.actions.setVoiceAvailability({muted: true});
  navigator.mediaDevices.getUserMedia = capture;
  navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
  await until(() => !session.store.getState().microphoneLost, 'Device return did not restore input');
  const track = session.store.getState().local.getAudioTracks()[0];
  if (!track || track.enabled || session.inspection.callId() !== client)
   throw new Error('Microphone recovery changed mute or room membership');
 } finally {
  navigator.mediaDevices.getUserMedia = capture;
  session.actions.leave();
 }
}
async function checkPresenceRecovery() {
 const backend = globalThis.voiceTestBackend;
 const session = createVoiceSession(defaultMedia);
 const admissions = [];
 let failures = 0;
 let recovered = false;
 globalThis.voiceTestBackend = {
  ...backend,
  async join(args) {
   admissions.push(args.client);
   return backend.join(args);
  },
  async poll(args) {
   if (args.client === admissions[0]) {
    if (++failures === 1) throw new ApiConnectionError('Temporary outage');
    peers.delete(args.client);
    throw new Error('Соединение завершено. Войдите в комнату снова.');
   }
   recovered = true;
   return backend.poll(args);
  }
 };
 try {
  await session.actions.join('signaling-test');
  const input = session.store.getState().local.getAudioTracks()[0];
  await until(() => recovered || !session.store.getState().room, 'Presence did not recover', 350);
  if (!recovered || admissions.length !== 2 || session.store.getState().local?.getAudioTracks()[0] !== input)
   throw new Error('Presence expiry discarded the active microphone or failed to readmit');
  globalThis.voiceTestBackend.poll = async () => {
   throw new Error('Нет доступа к голосовой комнате');
  };
  await until(() => !session.store.getState().room, 'Access denial did not end the call', 150);
  if (admissions.length !== 2 || input.readyState !== 'ended') throw new Error('Access denial allowed readmission');
 } finally {
  session.actions.leave();
  globalThis.voiceTestBackend = backend;
 }
}

async function checkRejoinControls() {
 const backend = globalThis.voiceTestBackend;
 const capture = navigator.mediaDevices.getUserMedia;
 const session = createVoiceSession(defaultMedia);
 let raw, firstPublished, releaseCapture;
 try {
  navigator.mediaDevices.getUserMedia = async () => {
   const stream = await capture();
   raw = stream.getAudioTracks()[0];
   return stream;
  };
  globalThis.voiceTestBackend = {
   ...backend,
   poll: async args => {
    firstPublished ??= session.store.getState().local?.getAudioTracks()[0];
    return backend.poll(args);
   }
  };
  session.actions.setMicVolume(0);
  if (!(await session.actions.join('gain-on-admission')) || !firstPublished || firstPublished === raw)
   throw new Error('Raw microphone was published while volume was zero');
  const analyser = audio.createAnalyser();
  const source = audio.createMediaStreamSource(new globalThis.MediaStream([firstPublished]));
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const hasTone = () => {
   analyser.getFloatTimeDomainData(samples);
   return samples.some(sample => Math.abs(sample) > 0.05);
  };
  try {
   await delay(120);
   if (hasTone()) throw new Error('Initial zero volume passed microphone audio');
   session.actions.setMicVolume(75);
   await until(hasTone, 'Raising gain did not restore the microphone on the same track');
  } finally {
   source.disconnect();
  }
  const lateStream = await capture();
  navigator.mediaDevices.getUserMedia = () =>
   new Promise(resolve => {
    releaseCapture = () => resolve(lateStream);
   });
  session.actions.savePreferences('mic', 'delayed-device');
  session.actions.leave();
  navigator.mediaDevices.getUserMedia = capture;
  if (!(await session.actions.join('next-room'))) throw new Error('Old device request blocked new room');
  releaseCapture();
  await until(() => lateStream.getTracks().every(t => t.readyState === 'ended'), 'Late device was retained');
  if (session.store.getState().preferences.mic === 'delayed-device') throw new Error('Old device changed new room');
 } finally {
  releaseCapture?.();
  session.actions.leave();
  globalThis.voiceTestBackend = backend;
  navigator.mediaDevices.getUserMedia = capture;
 }
}

async function checkSuspendedGainFallback() {
 const nativeContext = globalThis.AudioContext;
 const session = createVoiceSession(defaultMedia);
 const run = session.inspection.start('next_join', 5).probeId;
 try {
  globalThis.AudioContext = class extends nativeContext {
   resume() {
    return new Promise(() => {});
   }
  };
  if (!(await session.actions.join('gain-fallback'))) throw new Error('Suspended gain stopped room admission');
  if (session.store.getState().local.getAudioTracks()[0] !== inputTracks.at(-1))
   throw new Error('Fallback published an inactive gain track');
  const timeline = session.inspection.read(run, 0, 100).entries;
  if (!timeline.some(({event}) => event === 'microphone_gain_unavailable'))
   throw new Error('Gain fallback was not recorded on the voice timeline');
 } finally {
  session.actions.leave();
  globalThis.AudioContext = nativeContext;
 }
}

async function checkLateCapture() {
 const capture = navigator.mediaDevices.getUserMedia;
 const stream = audio.createMediaStreamDestination().stream;
 let release;
 navigator.mediaDevices.getUserMedia = () =>
  new Promise(resolve => {
   release = resolve;
  });
 const session = createVoiceSession(defaultMedia);
 try {
  const joined = session.actions.join('late-capture');
  session.actions.leave();
  if (await joined) throw new Error('Cancelled capture joined a room');
  release(stream);
  await until(() => stream.getTracks().every(track => track.readyState === 'ended'), 'Late capture retained a device');
  if (session.store.getState().room) throw new Error('Cancelled capture retained a device or joined the room');
 } finally {
  session.actions.leave();
  navigator.mediaDevices.getUserMedia = capture;
 }
}
async function checkCancelledCameraPrompt() {
 const capture = navigator.mediaDevices.getUserMedia;
 const session = createVoiceSession(defaultMedia);
 const mic = audio.createMediaStreamDestination().stream;
 const camera = await capture({video: true});
 let release;
 try {
  navigator.mediaDevices.getUserMedia = constraints =>
   constraints.video
    ? new Promise(resolve => {
       release = resolve;
      })
    : Promise.resolve(mic);
  const joined = session.actions.join('cancel-camera', true);
  await until(() => !!release, 'Camera prompt was not reached');
  session.actions.leave();
  await until(() => mic.getAudioTracks()[0].readyState === 'ended', 'Pending camera retained microphone');
  if (await joined) throw new Error('Cancelled video call was admitted');
  release(camera);
  await until(() => camera.getVideoTracks()[0].readyState === 'ended', 'Late camera retained');
 } finally {
  session.actions.leave();
  navigator.mediaDevices.getUserMedia = capture;
  release?.(camera);
  for (const track of [...mic.getTracks(), ...camera.getTracks()]) track.stop();
 }
}
async function checkCancelledNegotiation() {
 const originalPeerConnection = globalThis.RTCPeerConnection;
 const backend = globalThis.voiceTestBackend;
 const created = [];
 let entered, release;
 const signaling = new Promise(resolve => {
  entered = resolve;
 });
 const blocked = new Promise(resolve => {
  release = resolve;
 });
 globalThis.RTCPeerConnection = class extends originalPeerConnection {
  constructor(config) {
   super(config);
   created.push(this);
  }
 };
 globalThis.voiceTestBackend = {
  join: () => ({peers: [], signals: [], cursor: 0, iceServers: []}),
  poll: () => ({
   peers: [
    {client: 'zz-b', user: 'b'},
    {client: 'zz-c', user: 'c'}
   ],
   signals: [],
   cursor: 0
  }),
  signal: async () => {
   entered();
   await blocked;
  },
  leave: async () => {}
 };
 const session = createVoiceSession(defaultMedia);
 try {
  await session.actions.join('cancel-negotiation');
  await Promise.race([
   signaling,
   delay(3000).then(() => {
    throw new Error('No offer sent');
   })
  ]);
  session.actions.leave();
  release();
  await delay(100);
  if (created.some(pc => pc.connectionState !== 'closed'))
   throw new Error('Cancelled signaling created an orphan peer connection');
 } finally {
  session.actions.leave();
  created.forEach(pc => pc.close());
  globalThis.RTCPeerConnection = originalPeerConnection;
  globalThis.voiceTestBackend = backend;
 }
}
async function checkOutputGain(element) {
 const setVolume = outputVolume[0];
 const direct = element.srcObject;
 async function measure() {
  const source = audio.createMediaStreamSource(element.srcObject);
  const analyser = audio.createAnalyser();
  source.connect(analyser);
  try {
   await delay(150);
   const samples = new Float32Array(analyser.fftSize);
   analyser.getFloatTimeDomainData(samples);
   return {
    rms: Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length),
    peak: Math.max(...samples.map(Math.abs))
   };
  } finally {
   source.disconnect();
  }
 }
 const rms = async () => (await measure()).rms;
 const baseline = await rms();
 if (baseline < 0.01) throw new Error('Remote playback baseline silent');
 const nativeContext = globalThis.AudioContext;
 try {
  globalThis.AudioContext = class extends nativeContext {
   constructor() {
    super();
    void this.suspend();
   }
   resume() {
    return new Promise(() => {});
   }
  };
  setVolume(180);
  await delay(650);
  if (element.srcObject !== direct || (await rms()) < baseline * 0.5)
   throw new Error('Increasing output gain while context is suspended removed audible direct playback');
 } finally {
  setVolume(100);
  await delay(100);
  globalThis.AudioContext = nativeContext;
 }
 setVolume(180);
 await until(() => element.srcObject !== direct, 'No amplified stream');
 await delay(250);
 const boosted = await rms();
 if (boosted < baseline * 1.35 || boosted > baseline * 2.3)
  throw new Error('Incorrect boosted remote RMS: ' + JSON.stringify({baseline, boosted}));
 const amplified = element.srcObject;
 setVolume(100);
 await delay(250);
 if (element.srcObject !== amplified) throw new Error('Changing volume replaced the playback stream');
 const restored = await rms();
 if (restored < baseline * 0.65 || restored > baseline * 1.35)
  throw new Error('Returning to normal gain changed level: ' + JSON.stringify({baseline, restored}));
 setVolume(0);
 await delay(250);
 if (element.srcObject !== amplified || (await rms()) >= 0.001) throw new Error('Zero did not mute output');
 setVolume(100);
 await until(() => element.volume === 1, 'Normal playback did not resume');
 element.muted = true;
 setVolume(200);
 await until(() => element.srcObject !== direct, 'No maximum amplified stream');
 if (!element.muted) throw new Error('Gain transition cleared output mute');
 element.muted = false;
 await delay(250);
 const maximum = await rms();
 if (maximum < baseline * 1.5 || maximum > baseline * 2.3) throw new Error('Maximum gain did not amplify quiet input');
 const previous = inputs.map(gain => gain.gain.value);
 try {
  for (const input of inputs) input.gain.value = 0.38;
  await delay(450);
  const loud = await measure();
  if (loud.peak >= 0.995 || loud.rms <= maximum)
   throw new Error('Maximum gain clipped or silenced loud input: ' + JSON.stringify({maximum, loud}));
  return {baseline, boosted, restored, maximum, loud};
 } finally {
  inputs.forEach((gain, i) => {
   gain.gain.value = previous[i];
  });
  setVolume(100);
 }
}
async function check() {
 if (timing) {
  const result = await timing.finish(audio, connections);
  if (result.ok) result.audioOnlyStart = await assertAudioOnlyStart();
  if (!globalThis.rustP2p || !result.ok) return result;
  if (globalThis.rustP2p === 'reconnect' && readyCount < 2) throw new Error('Second SSE admission missing');
  if (deliveredHints !== 0) throw new Error('Legacy voice polling subscribed to SSE hints');
  if (!wakeCount) throw new Error('No authenticated voice-invalidate events received');
  for (const call of calls) call.leave();
  await delay(350);
  const last = voiceReads;
  await delay(1100);
  closeWake();
  if (voiceReads !== last || joinRequests !== 2) throw new Error('Unexpected poll or rejoin after deliberate leave');
  return {
   ...result,
   mode: globalThis.rustP2p,
   serverWakeEvents: wakeCount,
   deliveredHints,
   readyEvents: readyCount,
   readsStopped: true
  };
 }
 await until(
  () => calls.length === 2 && calls.every(call => call?.local?.getAudioTracks().length),
  'Microphones did not open',
  500
 );
 const microphones = calls.map(call => call.local.getAudioTracks()[0]);
 for (const input of inputs) input.gain.value = 0;
 await delay(6000);
 if (
  microphones.some(
   (track, i) => !track.enabled || track.readyState !== 'live' || calls[i].local.getAudioTracks()[0] !== track
  )
 )
  throw new Error('Silence disabled or replaced a microphone');
 for (const input of inputs) input.gain.value = 0.2;
 for (let i = 0; i < 100; i++) {
  const elements = [...document.querySelectorAll('audio')];
  if (
   elements.length === 2 &&
   elements.every(e => !e.paused && e.currentTime > 0 && e.srcObject?.getAudioTracks().length)
  ) {
   const probes = elements.map(e => {
    const source = audio.createMediaStreamSource(e.srcObject),
     analyser = audio.createAnalyser();
    source.connect(analyser);
    return {source, analyser};
   });
   await delay(250);
   const peaks = probes.map(({source, analyser}) => {
    const bins = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(bins);
    source.disconnect();
    return Math.round((bins.indexOf(Math.max(...bins)) * audio.sampleRate) / analyser.fftSize);
   });
   if (peaks.every(p => p > 0) && peaks.some(p => Math.abs(p - 440) < 35) && peaks.some(p => Math.abs(p - 880) < 35)) {
    const audioOnlyStart = await assertAudioOnlyStart();
    const outputGain = await checkOutputGain(elements[0]);
    if (turnUrl) {
     const reports = await Promise.all(connections.map(pc => pc.getStats()));
     if (
      reports.length !== 2 ||
      reports.some(
       stats =>
        ![...stats.values()].some(entry => {
         if (entry.type !== 'transport') return false;
         const pair = stats.get(entry.selectedCandidatePairId);
         return stats.get(pair?.localCandidateId)?.candidateType === 'relay';
        })
      )
     )
      throw new Error('Both clients must select a TURN relay candidate');
     root.unmount();
     return {ok: true, turnRelay: true, receiverHz: peaks, outputGain};
    }
    if (globalThis.voiceLiveKitTest) {
     const signalRecovery = recoverLocalSfu ? await recoverLocalSfu(audio, until) : undefined;
     if (!calls.every(call => call.audioOnly)) throw new Error('Clients did not join the audio-only pilot');
     calls[0].toggleMic();
     calls[0].toggleDeaf();
     await until(
      () => elements[0].muted && !calls[0].local.getAudioTracks()[0].enabled,
      'LiveKit deafen did not mute both paths'
     );
     calls[0].toggleDeaf();
     await until(() => !elements[0].muted && calls[0].muted, 'Undeafen lost the saved mute');
     calls[0].toggleMic();
     await until(() => calls[0].local.getAudioTracks()[0].enabled, 'LiveKit microphone did not unmute');
     await checkListenerJoin();
     const tracks = calls.flatMap(call => call.local.getTracks());
     root.unmount();
     if (tracks.some(track => track.readyState !== 'ended')) throw new Error('LiveKit retained the capture on unmount');
     return {
      ok: true,
      liveKit: true,
      audioOnlyStart,
      signalRecovery,
      receiverHz: peaks,
      outputGain,
      mediaControls: true,
      unmountReleased: true
     };
    }
    await checkInitialVoiceProbe();
    const before = displayRequests;
    const remoteVideoFrames = async () => {
     let n = 0;
     for (const pc of connections)
      for (const e of (await pc.getStats()).values()) {
       if (e.type === 'inbound-rtp' && (e.kind === 'video' || e.mediaType === 'video')) n += e.framesDecoded ?? 0;
      }
     return n;
    };
    const senderAudio = calls[0].local.getAudioTracks()[0];
    const originalFrames = await remoteVideoFrames();
    const nSignals = signals.filter(x => x.payload?.description).length;
    if (!(await calls[0].startPresentation({type: 'monitor'}))) throw new Error('Late synthetic screen share failed');
    let decoded = false;
    for (let i = 0; i < 60; i++) {
     if ((await remoteVideoFrames()) > originalFrames + 1) {
      decoded = true;
      break;
     }
     await delay(60);
    }
    await calls[0].stopPresentation();
    if (
     !decoded ||
     displayRequests !== before + 1 ||
     signals.filter(x => x.payload?.description).length !== nSignals ||
     senderAudio !== calls[0].local.getAudioTracks()[0]
    )
     throw new Error('Screen share did not reuse reserved video with uninterrupted microphone');
    if (globalThis.legacyVoice) {
     for (const pc of connections.filter(pc => pc.connectionState === 'connected')) {
      if (pc.getTransceivers().filter(t => t.receiver.track.kind === 'audio').length !== 1)
       throw new Error('Legacy voice negotiated an extra audio channel');
     }
    } else await checkShareAudio();
    const attendedConsent = await checkAttendedConsent(nativePc, until);
    await checkDeviceMenus();
    await checkRecovery();
    await checkLostMicrophone();
    await checkMediaControls();
    await checkListenerJoin();
    const tracks = calls.flatMap(v => v.store.getState().local.getTracks());
    root.unmount();
    await delay(50);
    if (peers.size || tracks.some(track => track.readyState !== 'ended'))
     return {ok: false, error: 'Unmount left microphone tracks or room membership active', members: peers.size};
    await checkCancelledNegotiation();
    await checkLateCapture();
    await checkCancelledCameraPrompt();
    await checkDeviceReturn();
    await checkPresenceRecovery();
    await checkRejoinControls();
    await checkSuspendedGainFallback();
    return {
     ok: true,
     receiverHz: peaks,
     outputGain,
     voiceProbe: true,
     audioOnlyStart,
     lateScreenShareDecoded: true,
     separateShareAudio: !globalThis.legacyVoice,
     attendedConsent,
     deviceMenus: true,
     peerRecovery: true,
     lostMicrophoneRecovered: true,
     deviceReturnMuted: true,
     unmountReleased: true,
     cancelledNegotiation: true,
     mediaControls: true,
     presenceReadmitted: true,
     accessDenialClosedCall: true,
     initialGainApplied: true,
     suspendedGainFallback: true,
     lateDeviceReleased: true,
     cancelledCameraReleased: true,
     lateCaptureReleased: true
    };
   }
  }
  await delay(150);
 }
 return {
  ok: false,
  states: calls.map(v => ({
   connections: Object.values(v.connections),
   error: v.error,
   streams: Object.keys(v.streams).length
  }))
 };
}
check()
 .catch(e => ({ok: false, error: String(e)}))
 .then(result => fetch('/result', {method: 'POST', body: JSON.stringify(result)}));
