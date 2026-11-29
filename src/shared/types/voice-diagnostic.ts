export type VoiceDiagnosticSample = {
 ms: number;
 input: number | null;
 filtered: number | null;
 outgoing: number | null;
 inbound: number | null;
 sent: number;
 received: number;
 playbackMuted: boolean;
 peers?: VoiceDiagnosticPeer[];
};

export type VoiceDiagnosticEvent = {ms: number; kind: string; slot?: number};

export type VoiceDiagnosticReport = {
 startedAt: number;
 samples: VoiceDiagnosticSample[];
 events: VoiceDiagnosticEvent[];
};

export type VoiceDiagnosticPeer = {
 slot: number;
 inbound: number | null;
 sent: number;
 received: number;
 playback?: {
  decoded: number | null;
  output: number | null;
  state: 'playing' | 'paused' | 'waiting' | 'muted' | 'error' | 'unattached';
  sink: 'default' | 'selected' | 'unavailable';
 };
 network?: {
  route?: 'host' | 'srflx' | 'prflx' | 'relay';
  protocol?: 'udp' | 'tcp' | 'tls';
  rttMs?: number;
  jitterMs?: number;
  bufferMs?: number;
  lost?: number;
  concealed?: number;
 };
};
