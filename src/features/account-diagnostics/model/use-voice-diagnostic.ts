import {useLayoutEffect, useRef, useState} from 'react';
import {webviewFreezeEvent} from '@/shared/api/freeze-watchdog';
import type {VoiceDiagnosticReport} from '@/shared/types/voice-diagnostic';
import {
 cancelVoiceDiagnostic,
 joinVoiceDiagnostic,
 sendVoiceDiagnostic,
 type VoiceDiagnosticLease
} from './services/voice-diagnostic-service';
import {makeVoiceDiagnosticReport} from './voice-diagnostic-report';

type Target = 'active_call' | 'next_join';
type Marker = 'speech_started' | 'heard' | 'not_heard';
type Phase = 'joining' | 'waiting' | 'running' | 'sending' | 'retry' | 'done' | 'stopped' | 'error';
type ProbeEntry = {seq: number; elapsedMs: number; event: string; data?: unknown};
type Inspection = {
 capturedRoom: (probeId: string) => string | undefined;
 start: (target: Target, duration: number) => {probeId: string};
 read: (
  probeId: string,
  cursor: number,
  limit: number
 ) => {startedAt: string; status: string; entries: ProbeEntry[]; nextCursor: number};
 stop: (probeId: string) => unknown;
 mark: (probeId: string, marker: Marker) => unknown;
 trace: (event: string) => void;
};
type Run = {
 account: string;
 session?: VoiceDiagnosticLease;
 probeId?: string;
 roomId?: string;
 cleanup?: () => void;
 finish?: () => void;
 report?: VoiceDiagnosticReport;
};

const durationSeconds = 90;
const markerText: Record<Marker, string> = {
 speech_started: 'Отмечено начало речи.',
 heard: 'Отмечено, что звук слышно.',
 not_heard: 'Отмечено, что звука не слышно.'
};

function cancelLease(session: VoiceDiagnosticLease | undefined) {
 if (session) void cancelVoiceDiagnostic(session).catch(() => {});
}

export function useVoiceDiagnostic(account: string | undefined, inspection: Inspection) {
 const runRef = useRef<Run | null>(null);
 const [status, setStatus] = useState<{account: string | undefined; phase?: Phase; message?: string}>({account});
 const currentStatus = status.account === account ? status : undefined;
 if (!currentStatus) setStatus({account});

 useLayoutEffect(
  () => () => {
   const run = runRef.current;
   if (run?.account !== account) return;
   runRef.current = null;
   run?.cleanup?.();
   cancelLease(run?.session);
  },
  [account, inspection]
 );

 function show(run: Run, phase: Phase, message?: string) {
  setStatus({account: run.account, phase, message});
 }

 async function upload(run: Run) {
  if (!run.session || !run.report || runRef.current !== run) return;
  show(run, 'sending');
  try {
   await sendVoiceDiagnostic(run.session, run.report, run.roomId);
   if (runRef.current !== run) return;
   runRef.current = null;
   show(run, 'done');
  } catch (error) {
   if (runRef.current !== run) return;
   if (error instanceof Error && error.message === 'VOICE_DIAG_ROOM_MISMATCH') {
    runRef.current = null;
    cancelLease(run.session);
    show(run, 'error', 'Замеры сделаны в разных звонках. Создайте новый сеанс и войдите в один звонок.');
   } else if (error instanceof Error && error.message === 'VOICE_DIAG_UNAVAILABLE') {
    runRef.current = null;
    show(run, 'error', 'Сеанс завершён или истёк. Чтобы продолжить, создайте новый сеанс в личке с ботом.');
   } else show(run, 'retry');
  }
 }

 async function start(code: string, target: Target) {
  if (!account || runRef.current) return;
  const run: Run = {account};
  runRef.current = run;
  show(run, 'joining');
  try {
   run.session = await joinVoiceDiagnostic(code);
   if (runRef.current !== run) {
    cancelLease(run.session);
    return;
   }
   run.probeId = inspection.start(target, durationSeconds).probeId;
  } catch (error) {
   cancelLease(run.session);
   if (runRef.current !== run) return;
   runRef.current = null;
   const message =
    error instanceof Error && error.message === 'probe_already_running'
     ? 'Уже идёт другой замер звонка. Остановите его и запросите новый код командой /diag.'
     : run.session
       ? 'Не удалось начать замер. Проверьте состояние звонка и запросите новый код командой /diag.'
       : 'Не удалось подключиться. Проверьте код и срок действия сеанса.';
   show(run, 'error', message);
   return;
  }
  const probeId = run.probeId;
  const entries: ProbeEntry[] = [];
  let cursor = 0;
  let previousPhase: string | undefined;
  const recordFreeze = () => inspection.trace('ui_freeze');
  window.addEventListener(webviewFreezeEvent, recordFreeze);
  const timer = window.setInterval(readProbe, 1000);
  run.cleanup = () => {
   window.clearInterval(timer);
   window.removeEventListener(webviewFreezeEvent, recordFreeze);
   try {
    inspection.stop(probeId);
   } catch {
    // A local MCP disconnect can already have disposed the shared probe.
   }
  };
  run.finish = () => {
   inspection.stop(probeId);
   readProbe();
  };
  readProbe();

  function readProbe() {
   if (runRef.current !== run) return;
   try {
    let result = inspection.read(probeId, cursor, 100);
    for (;;) {
     entries.push(...result.entries);
     cursor = result.nextCursor;
     if (result.entries.length < 100) break;
     result = inspection.read(probeId, cursor, 100);
    }
    if (result.status === 'finished') {
     run.roomId = inspection.capturedRoom(probeId);
     run.cleanup?.();
     run.cleanup = undefined;
     run.report = makeVoiceDiagnosticReport({startedAt: result.startedAt, entries});
     void upload(run);
    } else if (result.status !== previousPhase) {
     previousPhase = result.status;
     show(run, result.status === 'waiting' ? 'waiting' : 'running');
    }
   } catch {
    run.cleanup?.();
    runRef.current = null;
    cancelLease(run.session);
    show(run, 'error', 'Замер прервался. Чтобы попробовать снова, запросите новый код командой /diag.');
   }
  }
 }

 function stop() {
  const run = runRef.current;
  if (!run || run.account !== account) return;
  if (run.finish && currentStatus?.phase === 'running') {
   try {
    run.finish();
    return;
   } catch {
    // An expired local probe cannot produce a buffered report.
   }
  }
  if (run.report && currentStatus?.phase === 'retry') return;
  runRef.current = null;
  run.cleanup?.();
  cancelLease(run.session);
  show(run, 'stopped');
 }

 function mark(marker: Marker) {
  const run = runRef.current;
  if (run?.account !== account || !run?.probeId || currentStatus?.phase !== 'running') return;
  try {
   inspection.mark(run.probeId, marker);
   show(run, 'running', markerText[marker]);
  } catch {
   // The local probe may finish between rendering the control and clicking it.
  }
 }

 function retry() {
  const run = runRef.current;
  if (run?.account === account && run && currentStatus?.phase === 'retry') void upload(run);
 }

 return {phase: currentStatus?.phase, message: currentStatus?.message, start, stop, mark, retry};
}

export type VoiceDiagnosticModel = ReturnType<typeof useVoiceDiagnostic>;
