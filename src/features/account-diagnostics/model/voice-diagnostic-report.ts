import type {
 VoiceDiagnosticEvent,
 VoiceDiagnosticReport,
 VoiceDiagnosticSample,
 VoiceDiagnosticPeer
} from '@/shared/types/voice-diagnostic';

type ProbeEntry = {elapsedMs: number; event: string; data?: unknown};
const reportEvents = new Set([
 'probe_started',
 'join_started',
 'join_failed',
 'join_cancelled',
 'join_not_started',
 'join_timed_out',
 'completed',
 'call_left',
 'microphone_opened',
 'inbound_first_packets',
 'inbound_first_audio_energy',
 'playback_started',
 'playback_already_running',
 'playback_stopped',
 'camera_toggle_requested',
 'camera_on',
 'camera_off',
 'ui_freeze',
 'ice_connected',
 'ice_checking',
 'ice_disconnected',
 'ice_failed',
 'audio_track_replaced',
 'microphone_track_muted',
 'microphone_track_unmuted',
 'microphone_ended',
 'voice_controls_changed'
]);
const markers = new Set(['speech_started', 'heard', 'not_heard']);
const signalStages = new Map([
 ['capture', 'capture_signal'],
 ['post_noise', 'post_noise_signal'],
 ['outgoing', 'outgoing_signal']
]);
const iceStages = new Map([
 ['checking', 'ice_checking'],
 ['connected', 'ice_connected'],
 ['completed', 'ice_connected'],
 ['disconnected', 'ice_disconnected'],
 ['failed', 'ice_failed']
]);

const object = (value: unknown): Record<string, unknown> =>
 value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const level = (value: unknown) =>
 typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(1, value) : null;
const packets = (value: unknown) =>
 typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

function allowed<const T extends string>(value: unknown, ...options: T[]): T | undefined {
 return options.find(option => option === value);
}

function metric(value: unknown) {
 return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 300_000 ? value : undefined;
}

function count(value: unknown) {
 return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : undefined;
}

function sample(
 ms: number,
 data: Record<string, unknown>,
 includePeerStats: boolean,
 includeSlots: boolean,
 extended: boolean
): VoiceDiagnosticSample {
 const levels = object(data.levels);
 let inbound: number | null = null;
 let sent = 0;
 let received = 0;
 const peers: NonNullable<VoiceDiagnosticSample['peers']> = [];
 for (const source of includePeerStats ? list(data.sources) : []) {
  const slot = packets(object(source).slot);
  const peer: VoiceDiagnosticPeer = {slot, inbound: null, sent: 0, received: 0};
  const route = object(object(source).route);
  const network: NonNullable<VoiceDiagnosticPeer['network']> = {
   route: allowed(route.local, 'host', 'srflx', 'prflx', 'relay'),
   protocol: allowed(route.relayProtocol ?? route.protocol, 'udp', 'tcp', 'tls'),
   rttMs: metric(route.rttMs)
  };
  for (const row of list(object(source).audio)) {
   const audio = object(row);
   const window = object(audio.window);
   if (audio.type === 'outbound-rtp') peer.sent += packets(window.packetsSent);
   if (audio.type === 'inbound-rtp') {
    const rms = level(window.rms) ?? level(object(audio.values).audioLevel);
    if (rms !== null) inbound = Math.max(inbound ?? 0, rms);
    if (rms !== null) peer.inbound = Math.max(peer.inbound ?? 0, rms);
    peer.received += packets(window.packetsReceived);
    if (extended) {
     const jitter = metric(object(audio.values).jitterMs);
     const buffer = metric(window.jitterBufferMs);
     const lost = count(window.packetsLost);
     const concealed = count(window.concealedSamples);
     if (jitter !== undefined) network.jitterMs = Math.max(network.jitterMs ?? 0, jitter);
     if (buffer !== undefined) network.bufferMs = Math.max(network.bufferMs ?? 0, buffer);
     if (lost !== undefined) network.lost = count((network.lost ?? 0) + lost);
     if (concealed !== undefined) network.concealed = count((network.concealed ?? 0) + concealed);
    }
   }
  }
  sent += peer.sent;
  received += peer.received;
  if (extended && Object.values(network).some(value => value !== undefined)) peer.network = network;
  if (includeSlots && slot > 0 && slot <= 32 && peers.length < 8) peers.push(peer);
 }
 if (extended) {
  for (const entry of list(data.playback)) {
   const row = object(entry);
   const slot = packets(row.slot);
   const state = allowed(row.state, 'playing', 'paused', 'waiting', 'muted', 'error', 'unattached');
   const sink = allowed(row.sink, 'default', 'selected', 'unavailable');
   if (!state || !sink || slot < 1 || slot > 32) continue;
   let peer = peers.find(peer => peer.slot === slot);
   if (!peer && peers.length < 8) {
    peer = {slot, inbound: null, sent: 0, received: 0};
    peers.push(peer);
   }
   if (peer) peer.playback = {decoded: level(row.decoded), output: level(row.output), state, sink};
  }
 }
 return {
  ms,
  input: level(levels.inputRms),
  filtered: level(levels.afterNoiseRms),
  outgoing: level(levels.outgoingRms),
  inbound,
  sent,
  received,
  playbackMuted: object(data.output).muted === true,
  ...(includeSlots && {peers})
 };
}

export function makeVoiceDiagnosticReport(
 probe: {startedAt: string; entries: ProbeEntry[]},
 includeMultiplePeers = false,
 extended = false
): VoiceDiagnosticReport {
 const samples: VoiceDiagnosticSample[] = [];
 const events: VoiceDiagnosticEvent[] = [];
 const entries = probe.entries
  .filter(({elapsedMs}) => Number.isInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 130_000)
  .sort((left, right) => left.elapsedMs - right.elapsedMs);
 const multiplePeers =
  !includeMultiplePeers &&
  entries.find(entry => {
   if (entry.event !== 'sample') return false;
   const data = object(entry.data);
   // LiveKit includes the local publisher as an extra source.
   return list(data.sources).length > (data.transport === 'livekit' ? 2 : 1);
  });
 for (const entry of entries) {
  const ms = entry.elapsedMs;
  const data = object(entry.data);
  if (entry.event === 'sample') {
   if (samples.length < 100)
    samples.push(sample(ms, data, !multiplePeers, includeMultiplePeers, extended && includeMultiplePeers));
   continue;
  }
  let kind: string | undefined;
  if (entry.event === 'audio_first_signal') kind = signalStages.get(String(data.stage));
  else if (entry.event === 'ice_state') kind = iceStages.get(String(data.state));
  else if (entry.event === 'marker' && typeof data.event === 'string' && markers.has(data.event)) kind = data.event;
  else if (reportEvents.has(entry.event)) kind = entry.event;
  if (!kind || events.length >= (multiplePeers ? 149 : 150)) continue;
  const slot = packets(data.slot);
  if (multiplePeers && slot > 0) continue;
  events.push(slot > 0 && slot <= 32 ? {ms, kind, slot} : {ms, kind});
 }
 if (multiplePeers) {
  events.push({ms: multiplePeers.elapsedMs, kind: 'multiple_peers'});
  events.sort((left, right) => left.ms - right.ms);
 }
 return {startedAt: Date.parse(probe.startedAt), samples, events};
}
