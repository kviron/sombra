type Report = {id: string; type: string} & Record<string, unknown>;
export type VoiceNumbers = Record<string, number>;
export type StatsSource = {
 key: string;
 state: Record<string, string>;
 stats: RTCStatsReport | undefined;
};

const counters = [
 'packetsSent',
 'packetsReceived',
 'packetsLost',
 'bytesSent',
 'bytesReceived',
 'totalAudioEnergy',
 'totalSamplesDuration',
 'concealedSamples',
 'totalSamplesReceived',
 'jitterBufferDelay',
 'jitterBufferEmittedCount'
] as const;

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const candidateType = (value: unknown) =>
 value === 'host' || value === 'srflx' || value === 'prflx' || value === 'relay' ? value : null;
const protocol = (value: unknown) => (value === 'udp' || value === 'tcp' || value === 'tls' ? value : null);

export function summarizeVoiceStats(reports: Iterable<Report>) {
 const entries = [...reports];
 const byId = new Map(entries.map(report => [report.id, report]));
 const get = (id: unknown) => (typeof id === 'string' ? byId.get(id) : undefined);
 const pair = entries.map(report => report.type === 'transport' && get(report.selectedCandidatePairId)).find(Boolean);
 const selected = pair || undefined;
 const local = get(selected?.localCandidateId);
 const remote = get(selected?.remoteCandidateId);
 const rtt = number(selected?.currentRoundTripTime);
 const route = selected
  ? {
     local: candidateType(local?.candidateType),
     remote: candidateType(remote?.candidateType),
     protocol: protocol(local?.protocol),
     relayProtocol: protocol(local?.relayProtocol),
     rttMs: rtt === undefined ? null : rtt * 1000
    }
  : null;
 const audio = [];
 for (const report of entries) {
  if (
   !['media-source', 'outbound-rtp', 'inbound-rtp', 'remote-inbound-rtp'].includes(report.type) ||
   (report.kind ?? report.mediaType) !== 'audio'
  )
   continue;
  const values: VoiceNumbers = {};
  for (const field of [...counters, 'audioLevel', 'fractionLost']) {
   const value = number(report[field]);
   if (value !== undefined) values[field] = value;
  }
  for (const [field, key] of [
   ['jitter', 'jitterMs'],
   ['roundTripTime', 'rttMs']
  ]) {
   const value = number(report[field]);
   if (value !== undefined) values[key] = value * 1000;
  }
  audio.push({key: report.id, type: report.type, values});
 }
 return {route, audio};
}

export function voiceStatsWindow(current: VoiceNumbers, previous: VoiceNumbers | undefined) {
 const delta: VoiceNumbers = {};
 if (!previous) return delta;
 if (counters.some(field => field !== 'packetsLost' && current[field] < previous[field])) return delta;
 for (const field of counters) {
  const increment = current[field] - previous[field];
  if (Number.isFinite(increment) && increment >= 0) delta[field] = increment;
 }
 const {totalAudioEnergy, totalSamplesDuration, jitterBufferDelay, jitterBufferEmittedCount} = delta;
 if (totalSamplesDuration > 0 && totalAudioEnergy !== undefined)
  delta.rms = Math.sqrt(totalAudioEnergy / totalSamplesDuration);
 if (jitterBufferEmittedCount > 0 && jitterBufferDelay !== undefined)
  delta.jitterBufferMs = (jitterBufferDelay * 1000) / jitterBufferEmittedCount;
 delete delta.totalAudioEnergy;
 delete delta.totalSamplesDuration;
 delete delta.jitterBufferDelay;
 delete delta.jitterBufferEmittedCount;
 return delta;
}

export function inboundVoiceMilestones(current: VoiceNumbers, previous?: VoiceNumbers) {
 const reset = previous !== undefined && current.packetsReceived < previous.packetsReceived;
 const baseline = reset ? undefined : previous;
 return {
  packets: current.packetsReceived > (baseline?.packetsReceived ?? 0),
  energy: current.audioLevel > 0 || current.totalAudioEnergy > (baseline?.totalAudioEnergy ?? 0)
 };
}

export type IceProfile = 'stun' | 'turn_udp' | 'turn_tcp' | 'turn_tls';

function serverMatchesProfile(url: string, profile: IceProfile) {
 const scheme = url.split(':', 1)[0].toLowerCase();
 const transport = new URLSearchParams(url.split('?')[1]).get('transport')?.toLowerCase();
 switch (profile) {
  case 'stun':
   return scheme === 'stun' || scheme === 'stuns';
  case 'turn_udp':
   return scheme === 'turn' && (!transport || transport === 'udp');
  case 'turn_tcp':
   return scheme === 'turn' && transport === 'tcp';
  case 'turn_tls':
   return scheme === 'turns' && (!transport || transport === 'tcp');
 }
}

export async function checkIceProfile(servers: RTCIceServer[], profile: IceProfile, signal: AbortSignal) {
 const iceServers = servers.flatMap(server => {
  const urls = [server.urls].flat().filter(url => serverMatchesProfile(url, profile));
  return urls.length ? [{...server, urls}] : [];
 });
 if (!iceServers.length) return {profile, status: 'unavailable'};
 const peer = new RTCPeerConnection({iceServers, iceTransportPolicy: profile === 'stun' ? 'all' : 'relay'});
 const started = performance.now();
 const candidates: {type: string; protocol: string | null; firstMs: number}[] = [];
 const errors = new Set<number>();
 let timer: ReturnType<typeof setTimeout> | undefined;
 let abort = () => {};
 let fail = () => {};
 try {
  const done = new Promise<string>(resolve => {
   abort = () => resolve('cancelled');
   fail = () => resolve('gathering_failed');
   timer = setTimeout(() => resolve('timed_out'), 8000);
   signal.addEventListener('abort', abort, {once: true});
   if (signal.aborted) abort();
   peer.onicecandidate = ({candidate}) => {
    if (!candidate) {
     resolve('complete');
     return;
    }
    const type = candidateType(candidate.type);
    const transport = protocol(candidate.protocol);
    if (type && !candidates.some(item => item.type === type && item.protocol === transport))
     candidates.push({type, protocol: transport, firstMs: Math.round(performance.now() - started)});
   };
   peer.onicecandidateerror = event => errors.add(event.errorCode);
  });
  if (!signal.aborted) {
   peer.createDataChannel('ice-check');
   void peer.setLocalDescription().catch(fail);
  }
  const gathering = await done;
  const success = candidates.some(candidate => candidate.type === (profile === 'stun' ? 'srflx' : 'relay'));
  return {
   profile,
   status:
    gathering === 'cancelled' ? gathering : success ? 'ok' : gathering === 'complete' ? 'no_candidate' : gathering,
   candidates,
   errorCodes: [...errors]
  };
 } finally {
  clearTimeout(timer);
  signal.removeEventListener('abort', abort);
  peer.close();
 }
}
