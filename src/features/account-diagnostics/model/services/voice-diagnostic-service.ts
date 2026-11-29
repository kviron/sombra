import {api} from '@/shared/api/api';
import type {VoiceDiagnosticReport} from '@/shared/types/voice-diagnostic';

export type VoiceDiagnosticLease = {code: string; lease: string};

export async function joinVoiceDiagnostic(code: string): Promise<VoiceDiagnosticLease> {
 const {lease} = await api.voiceDiagnostics.join<{lease: string}>({code});
 return {code, lease};
}

export async function sendVoiceDiagnostic(
 session: VoiceDiagnosticLease,
 report: VoiceDiagnosticReport,
 roomId?: string
) {
 await api.voiceDiagnostics.submit({...session, report, ...(roomId ? {roomId} : {})});
}

export async function cancelVoiceDiagnostic(session: VoiceDiagnosticLease) {
 await api.voiceDiagnostics.cancel(session);
}
