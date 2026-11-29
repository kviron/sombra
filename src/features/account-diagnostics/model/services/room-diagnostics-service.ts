import {api} from '@/shared/api/api';
import type {VoiceDiagnosticReport} from '@/shared/types/voice-diagnostic';

type ChannelScope = {group: string; room: string};
type SharingScope = {room: string; run: string; client: string};
export type RoomDiagnosticBatch = {
 id: string;
 run: string;
 user: string;
 name: string;
 receivedAt: number;
 report: VoiceDiagnosticReport;
};

export type RoomDiagnosticAnalysis = {batch: string; result: string | null};

export const roomDiagnosticsService = {
 config: (input: ChannelScope & {enabled: boolean; allowSombra: boolean}) =>
  api.voiceDiagnostics.roomConfig<{run: string | null; allowSombra: boolean}>(input),
 history: (input: ChannelScope & {before?: string}) =>
  api.voiceDiagnostics.roomHistory<{
   batches: RoomDiagnosticBatch[];
   next: string | null;
   analysis: RoomDiagnosticAnalysis[];
  }>(input),
 analyze: (input: ChannelScope & {batch: string}) =>
  api.voiceDiagnostics.roomAnalyze<{id: string; result: string | null}>(input),
 sharing: (input: SharingScope & {enabled: boolean}) => api.voiceDiagnostics.roomSharing(input),
 submit: (input: SharingScope & {batch: string; report: VoiceDiagnosticReport}) =>
  api.voiceDiagnostics.roomSubmit(input)
};
