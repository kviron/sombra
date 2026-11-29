export type VoiceDiagnosticSample = {
 ms: number;
 input: number | null;
 filtered: number | null;
 outgoing: number | null;
 inbound: number | null;
 sent: number;
 received: number;
 playbackMuted: boolean;
};

export type VoiceDiagnosticEvent = {ms: number; kind: string; slot?: number};

export type VoiceDiagnosticReport = {
 startedAt: number;
 samples: VoiceDiagnosticSample[];
 events: VoiceDiagnosticEvent[];
};
