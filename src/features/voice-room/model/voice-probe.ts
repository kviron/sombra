import type {Call} from './voice-call';
import {physicalMicrophoneTrack} from './voice-input';
import {
 checkIceProfile,
 summarizeVoiceStats,
 voiceStatsWindow,
 type IceProfile,
 type VoiceNumbers
} from './voice-inspection';
import type {VoiceStore} from './voice-store';

type ProbeEntry = {seq: number; elapsedMs: number; event: string; data?: unknown};
type Probe = {
 id: string;
 started: number;
 duration: number;
 status: 'waiting' | 'running' | 'finished';
 callId?: string;
 entries: ProbeEntry[];
 seq: number;
 deadline?: ReturnType<typeof setTimeout>;
 interval?: ReturnType<typeof setInterval>;
 inFlight: boolean;
 previous: Map<string, VoiceNumbers>;
 slots: Map<string, number>;
 meter: ReturnType<typeof createMeter>;
};

const trackState = (track?: MediaStreamTrack) =>
 track ? {readyState: track.readyState, enabled: track.enabled, muted: track.muted} : null;

function createMeter() {
 let context: AudioContext | undefined;
 const nodes = new Map<MediaStreamTrack, {source: MediaStreamAudioSourceNode; analyser: AnalyserNode}>();
 function dispose() {
  nodes.forEach(({source, analyser}) => {
   source.disconnect();
   analyser.disconnect();
  });
  nodes.clear();
  if (context) void context.close().catch(() => {});
  context = undefined;
 }
 function read(raw: MediaStreamTrack, outgoing?: MediaStreamTrack) {
  for (const [track, {source, analyser}] of nodes) {
   if (track !== raw && track !== outgoing) {
    source.disconnect();
    analyser.disconnect();
    nodes.delete(track);
   }
  }
  function level(track?: MediaStreamTrack) {
   if (!track || track.readyState !== 'live') return null;
   try {
    context ??= new AudioContext();
    let node = nodes.get(track);
    if (!node) {
     const source = context.createMediaStreamSource(new MediaStream([track]));
     const analyser = context.createAnalyser();
     analyser.fftSize = 512;
     source.connect(analyser);
     node = {source, analyser};
     nodes.set(track, node);
     void context.resume().catch(() => {});
    }
    if (context.state !== 'running') return null;
    const samples = new Float32Array(node.analyser.fftSize);
    node.analyser.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((energy, sample) => energy + sample * sample, 0) / samples.length);
   } catch {
    return null;
   }
  }
  const inputRms = level(raw);
  return {inputRms, outgoingRms: outgoing === raw ? inputRms : level(outgoing)};
 }
 return {read, dispose};
}

export function createVoiceProbe(current: () => Call | null, store: VoiceStore) {
 let probe: Probe | undefined;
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
 async function snapshot(run?: Probe) {
  const call = current();
  if (!call || call.stop) return {callId: null, transport: null, sources: []};
  const {preferences, availability} = store.getState();
  const raw = physicalMicrophoneTrack(call.microphone);
  const outgoing = call.stream.getAudioTracks()[0];
  const levels = run?.meter.read(raw, outgoing) ?? {inputRms: null, outgoingRms: null};
  const sources = (await call.inspectTransport?.()) ?? [];
  if (current() !== call || call.stop || run?.status === 'finished')
   return {callId: null, transport: null, sources: []};
  const previous = new Map<string, VoiceNumbers>();
  const data = sources.map(({key, state, stats}, index) => {
   if (run && !run.slots.has(key)) run.slots.set(key, run.slots.size + 1);
   const slot = run?.slots.get(key) ?? index + 1;
   const summary = summarizeVoiceStats(stats?.values() ?? []);
   return {
    slot,
    state,
    availability: stats ? 'available' : 'unavailable',
    route: summary.route,
    audio: summary.audio.slice(0, 16).map(report => {
     const series = `${slot}:${report.key}`;
     previous.set(series, report.values);
     return {
      type: report.type,
      values: report.values,
      window: voiceStatsWindow(report.values, run?.previous.get(series))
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
   output: {muted: availability.deaf, volume: preferences.volume},
   sources: data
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
  snapshot,
  ice(profile: IceProfile, signal: AbortSignal) {
   return checkIceProfile(current()?.iceServers?.() ?? [], profile, signal);
  },
  trace(event: string, data?: Record<string, unknown>) {
   if (probe && probe.status !== 'finished') append(probe, event, data);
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
   if (probe?.callId === call.client) finish(probe, 'call_left');
  },
  start(target: 'active_call' | 'next_join', duration = 30) {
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
    meter: createMeter()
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
