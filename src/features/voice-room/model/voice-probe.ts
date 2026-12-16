import type {Call} from './voice-call';
import {physicalMicrophoneTrack, type MediaPreferences} from './voice-input';
import {
 checkIceProfile,
 inboundVoiceMilestones,
 summarizeVoiceStats,
 voiceStatsWindow,
 type IceProfile,
 type VoiceNumbers
} from './voice-inspection';
import type {VoiceStore} from './voice-store';
import {createVoiceProbeMeter} from './voice-probe-meter';

type ProbeEntry = {seq: number; elapsedMs: number; event: string; data?: unknown};
type Probe = {
 id: string;
 started: number;
 duration: number;
 status: 'waiting' | 'running' | 'finished';
 callId?: string;
 roomId?: string;
 entries: ProbeEntry[];
 seq: number;
 deadline?: ReturnType<typeof setTimeout>;
 interval?: ReturnType<typeof setInterval>;
 inFlight: boolean;
 previous: Map<string, VoiceNumbers>;
 slots: Map<string, number>;
 meter: ReturnType<typeof createVoiceProbeMeter>;
 playbackSlots: Set<number>;
 extended: boolean;
 inbound: Map<string, {packets: boolean; energy: boolean}>;
};

const trackState = (track?: MediaStreamTrack) =>
 track ? {readyState: track.readyState, enabled: track.enabled, muted: track.muted} : null;

export function createVoiceProbe(current: () => Call | null, store: VoiceStore) {
 let probe: Probe | undefined;
 const playing = new Map<string, HTMLMediaElement>();
 const players = new Map<string, HTMLMediaElement>();
 const playbackState = (element: HTMLMediaElement) => ({muted: element.muted, volume: element.volume});
 function append(run: Probe, event: string, data?: unknown) {
  if (run.entries.length === 256) run.entries.shift();
  run.entries.push({seq: ++run.seq, elapsedMs: Math.round(performance.now() - run.started), event, data});
 }
 function finish(run: Probe, event: string) {
  if (run.status === 'finished') return;
  append(run, event);
  run.status = 'finished';
  clearTimeout(run.deadline);
  clearInterval(run.interval);
  run.meter.dispose();
 }
 function slotFor(run: Probe, peer: string) {
  if (!run.slots.has(peer)) run.slots.set(peer, run.slots.size + 1);
  return run.slots.get(peer)!;
 }
 function watchStages(run: Probe, call: Call) {
  run.meter.observe('capture', call.microphone && physicalMicrophoneTrack(call.microphone));
  run.meter.observe('post_noise', call.microphone);
  run.meter.observe('outgoing', call.outgoingReady ? call.stream.getAudioTracks()[0] : undefined);
 }
 function samplePlayback(run: Probe, streams: Record<string, MediaStream>) {
  const playback = [];
  const observed = new Set<number>();
  for (const [peer, stream] of Object.entries(streams)) {
   if (playback.length >= 8) break;
   const decoded = stream.getAudioTracks().find(track => track.readyState === 'live');
   if (!decoded) continue;
   const slot = slotFor(run, peer);
   if (slot > 32) continue;
   const element = players.get(peer);
   const input = element?.srcObject;
   const outputTrack = input instanceof MediaStream ? input.getAudioTracks()[0] : undefined;
   let state = 'unattached';
   if (element) {
    if (element.error) state = 'error';
    else if (element.muted || element.volume === 0) state = 'muted';
    else if (element.paused || element.ended) state = 'paused';
    else if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !outputTrack) state = 'waiting';
    else state = 'playing';
   }
   observed.add(slot);
   run.meter.observe(`decoded:${slot}`, decoded, true);
   const separateOutput = state === 'playing' && outputTrack !== decoded ? outputTrack : undefined;
   run.meter.observe(`player:${slot}`, separateOutput, true);
   const decodedRms = run.meter.level(`decoded:${slot}`);
   const sourceRms = separateOutput ? run.meter.level(`player:${slot}`) : decodedRms;
   const output = state === 'playing' && sourceRms !== null ? sourceRms * element!.volume : null;
   playback.push({
    slot,
    decoded: decodedRms,
    output: ['paused', 'muted', 'error'].includes(state) ? 0 : output,
    state,
    sink: element?.setSinkId ? (element.sinkId && element.sinkId !== 'default' ? 'selected' : 'default') : 'unavailable'
   });
  }
  for (const slot of run.playbackSlots) {
   if (observed.has(slot)) continue;
   run.meter.observe(`decoded:${slot}`);
   run.meter.observe(`player:${slot}`);
  }
  run.playbackSlots = observed;
  return playback;
 }
 function markInbound(run: Probe, series: string, slot: number, values: VoiceNumbers, previous?: VoiceNumbers) {
  const seen = previous && values.packetsReceived < previous.packetsReceived ? undefined : run.inbound.get(series);
  const evidence = inboundVoiceMilestones(values, previous);
  if (evidence.packets && !seen?.packets)
   append(run, 'inbound_first_packets', {slot, observedInStats: true, packetsReceived: values.packetsReceived});
  if (evidence.energy && !seen?.energy)
   append(run, 'inbound_first_audio_energy', {slot, observedInStats: true, audioLevel: values.audioLevel});
  run.inbound.set(series, {packets: !!seen?.packets || evidence.packets, energy: !!seen?.energy || evidence.energy});
 }
 async function snapshot(run?: Probe) {
  const call = current();
  if (!call || call.stop) return {callId: null, transport: null, sources: []};
  const {preferences, availability, streams} = store.getState();
  const raw = call.microphone && physicalMicrophoneTrack(call.microphone);
  const outgoing = call.outgoingReady ? call.stream.getAudioTracks()[0] : undefined;
  const outputGain = outgoing && call.micGain?.track === outgoing ? call.micGain.gain.gain.value : 1;
  if (run) watchStages(run, call);
  const levels = run?.meter.read() ?? {
   inputRms: null,
   afterNoiseRms: null,
   outgoingRms: null,
   contextState: 'unavailable'
  };
  const sources = (await call.inspectTransport?.()) ?? [];
  if (current() !== call || call.stop || run?.status === 'finished')
   return {callId: null, transport: null, sources: []};
  const previous = new Map<string, VoiceNumbers>();
  const data = sources.map(({key, state, stats}, index) => {
   const slot = run ? slotFor(run, key) : index + 1;
   const summary = summarizeVoiceStats(stats?.values() ?? []);
   return {
    slot,
    state,
    availability: stats ? 'available' : 'unavailable',
    route: summary.route,
    audio: summary.audio.slice(0, 16).map(report => {
     const series = `${slot}:${report.key}`;
     const before = run?.previous.get(series);
     previous.set(series, report.values);
     if (run && report.type === 'inbound-rtp') markInbound(run, series, slot, report.values, before);
     return {
      type: report.type,
      values: report.values,
      window: voiceStatsWindow(report.values, before)
     };
    })
   };
  });
  if (run) run.previous = previous;
  return {
   callId: call.client,
   transport: call.audioOnly ? 'livekit' : 'p2p',
   sourceLimit: 8,
   tracks: {physical: trackState(raw), outgoing: trackState(outgoing)},
   levels,
   processing: {
    capturePoint: 'after_browser_processing',
    browserEchoCancellationRequested: preferences.echo,
    noiseMode: preferences.noise,
    outgoingGainPercent: preferences.micVolume,
    outgoingGainFactor: outputGain
   },
   output: {muted: availability.deaf, volume: preferences.volume},
   sources: data,
   playback: run && run.extended ? samplePlayback(run, streams) : undefined
  };
 }
 async function sample(run: Probe) {
  if (run.inFlight || run.status !== 'running') return;
  run.inFlight = true;
  try {
   const data = await snapshot(run);
   if (run.status === 'running' && data.callId === run.callId) append(run, 'sample', data);
  } catch {
   if (run.status === 'running') append(run, 'sample_unavailable');
  } finally {
   run.inFlight = false;
  }
 }
 function bind(call: Call) {
  if (!probe || probe.status !== 'waiting') return;
  const run = probe;
  clearTimeout(run.deadline);
  run.status = 'running';
  run.callId = call.client;
  run.roomId = call.room;
  for (const [peer, element] of playing) {
   if (!element.isConnected || element.paused || element.ended) {
    playing.delete(peer);
    continue;
   }
   append(run, 'playback_already_running', {slot: slotFor(run, peer), ...playbackState(element)});
  }
  run.deadline = setTimeout(() => finish(run, 'completed'), run.duration * 1000);
  run.interval = setInterval(() => void sample(run), 1000);
  void sample(run);
 }
 function find(id: string) {
  if (!probe || id !== probe.id) throw new Error('probe_not_found');
  return probe;
 }
 return {
  callId: () => current()?.client ?? null,
  capturedRoom: (probeId: string) => find(probeId).roomId,
  snapshot,
  ice(profile: IceProfile, signal: AbortSignal) {
   return checkIceProfile(current()?.iceServers?.() ?? [], profile, signal);
  },
  trace(event: string, data?: Record<string, unknown>) {
   if (probe && probe.status !== 'finished') append(probe, event, data);
  },
  traceCall(call: Call, event: string, data?: Record<string, unknown>) {
   if (probe?.status === 'running' && probe.callId === call.client) append(probe, event, data);
  },
  mediaChanged(call: Call) {
   if (probe?.status === 'running' && probe.callId === call.client) watchStages(probe, call);
  },
  tracePeer(peer: string, event: string, data: Record<string, unknown>) {
   if (probe?.status === 'running') append(probe, event, {slot: slotFor(probe, peer), ...data});
  },
  microphoneOpened(track: MediaStreamTrack, preferences: MediaPreferences, call?: Call) {
   if (!probe || probe.status === 'finished' || (call && probe.callId !== call.client)) return;
   if (call && probe.status !== 'running') return;
   append(probe, 'microphone_opened', {
    noiseMode: preferences.noise,
    browserEchoCancellationRequested: preferences.echo
   });
   if (!call) probe.meter.observe('capture', track);
  },
  playback(peer: string, phase: 'playing' | 'stopped', element: HTMLMediaElement) {
   if (!current()) return;
   if (phase === 'playing') {
    playing.set(peer, element);
    if (probe?.status === 'running')
     append(probe, 'playback_started', {slot: slotFor(probe, peer), ...playbackState(element)});
   } else if (playing.get(peer) === element) {
    playing.delete(peer);
    if (probe?.status === 'running') append(probe, 'playback_stopped', {slot: slotFor(probe, peer)});
   }
  },
  observePlayback(peer: string, element: HTMLMediaElement) {
   players.set(peer, element);
   return () => {
    if (players.get(peer) === element) players.delete(peer);
   };
  },
  bind,
  joinStarted() {
   if (!probe || probe.status !== 'waiting') return;
   const run = probe;
   clearTimeout(run.deadline);
   run.deadline = setTimeout(() => finish(run, 'join_timed_out'), 35_000);
   append(run, 'join_started');
  },
  joinFailed() {
   if (probe) finish(probe, 'join_failed');
  },
  joinCancelled() {
   if (probe) finish(probe, 'join_cancelled');
  },
  left(call: Call) {
   playing.clear();
   players.clear();
   if (probe?.callId === call.client) finish(probe, 'call_left');
  },
  start(target: 'active_call' | 'next_join', duration = 30, extended = false) {
   if (probe && probe.status !== 'finished') throw new Error('probe_already_running');
   const call = current();
   if (target === 'active_call' && !call) throw new Error('no_active_call');
   if (target === 'next_join' && store.getState().busy) throw new Error('busy');
   const run: Probe = {
    id: crypto.randomUUID(),
    started: performance.now(),
    duration,
    status: 'waiting',
    entries: [],
    seq: 0,
    inFlight: false,
    previous: new Map(),
    slots: new Map(),
    inbound: new Map(),
    playbackSlots: new Set(),
    extended,
    meter: createVoiceProbeMeter((event, data) => {
     if (probe === run && run.status !== 'finished') append(run, event, data);
    })
   };
   probe = run;
   append(run, 'probe_started', {target});
   run.deadline = setTimeout(() => finish(run, 'join_not_started'), 30_000);
   if (target === 'active_call' && call) bind(call);
   return {probeId: run.id, status: run.status, intervalMs: 1000};
  },
  read(id: string, cursor = 0, limit = 20) {
   const run = find(id);
   const entries = run.entries.filter(entry => entry.seq > cursor).slice(0, Math.min(100, Math.max(1, limit)));
   return {
    probeId: run.id,
    startedAt: new Date(performance.timeOrigin + run.started).toISOString(),
    status: run.status,
    entries,
    nextCursor: entries.at(-1)?.seq ?? cursor,
    cursorExpired: (run.entries[0]?.seq ?? 1) > cursor + 1
   };
  },
  mark(id: string, event: string) {
   const run = find(id);
   if (run.status === 'finished') throw new Error('probe_finished');
   append(run, 'marker', {event});
   return {seq: run.seq};
  },
  stop(id: string) {
   const run = find(id);
   finish(run, 'stopped');
   return {probeId: run.id, status: run.status};
  },
  reset() {
   if (probe) finish(probe, 'disabled');
   probe = undefined;
  }
 };
}
