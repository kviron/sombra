import type {Selection} from './selection';

type StagedWallpaper = {
 raw: string;
 ready: Promise<void>;
 firstFrame: () => Promise<boolean>;
 fail: (reason?: Error) => void;
 settle: (committed: boolean) => void;
};
const pending = new Map<string, StagedWallpaper>();
const frameError = 'Не удалось показать фон на этом устройстве.';

export function stagedWallpaper(scope?: string) {
 return scope ? pending.get(scope) : undefined;
}

/** One candidate per view scope, in memory only. Only its actual display layer can accept it. */
export function beginWallpaperStage(
 scope: string,
 selection: Selection,
 signal: AbortSignal,
 notify: () => void
): StagedWallpaper {
 signal.throwIfAborted();
 pending.get(scope)?.fail();
 let resolveReady: () => void = () => {};
 let rejectReady: (error: Error) => void = () => {};
 let report: (ok: boolean) => void = () => {};
 const ready = new Promise<void>((resolve, reject) => {
  resolveReady = resolve;
  rejectReady = reject;
 });
 const committed = new Promise<boolean>(resolve => {
  report = resolve;
 });
 let ended = false;
 const abort = () => settle(false);
 function settle(success: boolean, reason?: Error) {
  if (ended) return;
  ended = true;
  window.clearTimeout(timeout);
  signal.removeEventListener('abort', abort);
  if (pending.get(scope) === stage) pending.delete(scope);
  if (!success) rejectReady(reason ?? new Error(frameError));
  report(success);
  notify();
 }
 const fail = (reason?: Error) => settle(false, reason);
 const timeout = window.setTimeout(abort, 18_000);
 const stage = {
  raw: JSON.stringify(selection),
  ready,
  firstFrame: () => {
   if (!ended && pending.get(scope) === stage) resolveReady();
   return committed;
  },
  fail,
  settle
 };
 signal.addEventListener('abort', abort, {once: true});
 pending.set(scope, stage);
 notify();
 return stage;
}
