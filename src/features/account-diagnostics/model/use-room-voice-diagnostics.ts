import {useEffect, useRef, useState} from 'react';
import {webviewFreezeEvent} from '@/shared/api/freeze-watchdog';
import {makeVoiceDiagnosticReport} from './voice-diagnostic-report';
import {roomDiagnosticsService} from './services/room-diagnostics-service';
import type {VoiceDiagnosticReport} from '@/shared/types/voice-diagnostic';

type Inspection = {
 callId: () => string | null;
 start: (target: 'active_call', duration: number, extended?: boolean) => {probeId: string};
 read: (
  id: string,
  cursor: number,
  limit: number
 ) => {
  startedAt: string;
  status: string;
  entries: {elapsedMs: number; event: string; data?: unknown}[];
  nextCursor: number;
 };
 stop: (id: string) => unknown;
 trace: (event: string) => void;
};
type Sharing = 'starting' | 'sending' | 'stopped' | 'error';

function readStopped(key: string) {
 try {
  return localStorage.getItem(key) === 'stopped';
 } catch {
  return false;
 }
}

export function useRoomVoiceDiagnostics(
 account: string | undefined,
 room: string | undefined | null,
 run: string | undefined | null,
 inspection: Inspection,
 extended = false
) {
 const key = account && room ? `sombra.voice.diagnostics:${account}:${room}` : '';
 const [choice, setChoice] = useState<{key: string; stopped: boolean}>();
 const [status, setStatus] = useState<{run: string; value: Sharing}>();
 const stopped = choice?.key === key ? choice.stopped : Boolean(key && readStopped(key));
 const active = useRef<{stop: () => void} | null>(null);

 useEffect(() => {
  if (!key || !room || !run || stopped) return;
  let cancelled = false;
  let probe: string | undefined;
  let client: string | null = null;
  let cursor = 0;
  let pending: {batch: string; report: VoiceDiagnosticReport} | undefined;
  let busy = false;
  let ticks = 0;
  const show = (value: Sharing) => {
   if (!cancelled) setStatus({run, value});
  };
  const stopProbe = () => {
   if (probe) inspection.stop(probe);
   probe = undefined;
   cursor = 0;
   pending = undefined;
  };
  const handle = {
   stop() {
    cancelled = true;
    stopProbe();
   }
  };
  active.current = handle;
  const freeze = () => inspection.trace('ui_freeze');
  window.addEventListener(webviewFreezeEvent, freeze);

  async function tick() {
   if (cancelled || busy) return;
   const current = inspection.callId();
   if (!current) return;
   busy = true;
   try {
    if (current !== client) {
     stopProbe();
     await roomDiagnosticsService.sharing({room: room!, run: run!, client: current, enabled: true});
     if (cancelled || inspection.callId() !== current) return;
     client = current;
    }
    if (!probe) {
     probe = inspection.start('active_call', 90, extended).probeId;
     ticks = 0;
    }
    ticks++;
    if (pending || ticks >= 5) {
     const result = inspection.read(probe, cursor, 100);
     if (!pending && result.entries.length) {
      const report = makeVoiceDiagnosticReport(result, true, extended);
      cursor = result.nextCursor;
      if (report.samples.length || report.events.length) pending = {batch: crypto.randomUUID(), report};
     }
     if (pending) {
      await roomDiagnosticsService.submit({room: room!, run: run!, client: current, ...pending});
      if (cancelled) return;
      pending = undefined;
      show('sending');
     }
     if (result.status === 'finished' && result.entries.length < 100 && cursor === result.nextCursor) stopProbe();
     ticks = 0;
    }
   } catch {
    show('error');
   } finally {
    busy = false;
   }
  }

  show('starting');
  const timer = window.setInterval(() => void tick(), 1_000);
  void tick();
  return () => {
   window.clearInterval(timer);
   window.removeEventListener(webviewFreezeEvent, freeze);
   handle.stop();
   if (active.current === handle) active.current = null;
  };
 }, [extended, inspection, key, room, run, stopped]);

 function toggle() {
  if (!key || !room || !run) return;
  const next = !stopped;
  try {
   if (next) localStorage.setItem(key, 'stopped');
   else localStorage.removeItem(key);
  } catch {
   // The in-memory choice still applies until this client closes.
  }
  if (next) {
   active.current?.stop();
   const client = inspection.callId();
   if (client) void roomDiagnosticsService.sharing({room, run, client, enabled: false}).catch(() => {});
  }
  setChoice({key, stopped: next});
 }

 return run && key
  ? {status: stopped ? ('stopped' as const) : status?.run === run ? status.value : ('starting' as const), toggle}
  : undefined;
}
