import type {Selection} from './selection';

type StagedScene = {
 raw: string;
 ready: Promise<void>;
 firstFrame: () => Promise<boolean>;
 fail: () => void;
 settle: (committed: boolean) => void;
};
const pending = new Map<string, StagedScene>();
const frameError = 'Не удалось воспроизвести сцену на этом устройстве.';

export function stagedWallpaper(scope?: string) {
 return scope ? pending.get(scope) : undefined;
}

/** One candidate per view scope, in memory only. Only its actual display layer can accept it. */
export function beginWallpaperStage(
 scope: string,
 selection: Selection,
 signal: AbortSignal,
 notify: () => void
): StagedScene {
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
 function settle(success: boolean) {
  if (ended) return;
  ended = true;
  window.clearTimeout(timeout);
  signal.removeEventListener('abort', fail);
  if (pending.get(scope) === stage) pending.delete(scope);
  if (!success) rejectReady(new Error(frameError));
  report(success);
  notify();
 }
 const fail = () => settle(false);
 const timeout = window.setTimeout(fail, 18_000);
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
 signal.addEventListener('abort', fail, {once: true});
 pending.set(scope, stage);
 notify();
 return stage;
}
