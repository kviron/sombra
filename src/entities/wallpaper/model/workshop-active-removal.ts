import {parseSelection} from './selection.ts';

type Outcome = 'removed' | 'cleanupPending';
export type WorkshopRemovalResult = {outcome: Outcome; fallbackNotSaved?: true};

export async function removeWorkshopCopy(
 item: string,
 signal: AbortSignal,
 api: {
  current: () => string | null;
  intent: () => symbol | undefined;
  clear: () => Promise<void>;
  lookup: (assetId: string) => Promise<string | null>;
  prepare: (itemId: string, assetId: string) => Promise<string>;
  suspend: (selection: string, assetId: string) => (() => void) | undefined;
  commit: (ticket: string) => Promise<Outcome>;
  release: (ticket: string) => Promise<void>;
  removeInactive: (itemId: string) => Promise<Outcome>;
  wait: () => Promise<void>;
 }
): Promise<WorkshopRemovalResult> {
 const before = api.current();
 const intent = api.intent();
 const sameSelection = () => api.current() === before && api.intent() === intent;
 const selection = parseSelection(before);
 const asset = selection?.mode === 'custom' && selection.asset.source === 'desktop' ? selection.asset : undefined;
 const origin = asset?.workshopId ?? (asset?.stream ? await api.lookup(asset.id) : null);
 function check() {
  signal.throwIfAborted();
  if (!sameSelection()) throw new Error('Фон уже изменился. Удаление отменено.');
 }
 check();
 if (!before || !asset || origin !== item) return {outcome: await api.removeInactive(item)};

 // Native must match this exact cached source against the target receipt before
 // the UI even temporarily detaches its selected layer.
 const ticket = await api.prepare(item, asset.id);
 let releasing: Promise<void> | undefined;
 const release = () => (releasing ??= api.release(ticket).catch(() => {}));
 const cancelQueuedCommit = () => {
  void release();
 };
 signal.addEventListener('abort', cancelQueuedCommit, {once: true});
 let resume: (() => void) | undefined;
 let keepFallback = false;
 try {
  check();
  resume = api.suspend(before, asset.id);
  if (!resume) throw new Error('Фон ещё используется в другом окне или вкладке.');
  for (let attempt = 0; ; attempt++) {
   check();
   let outcome: Outcome;
   try {
    outcome = await api.commit(ticket);
   } catch (reason) {
    if (reason !== 'workshop-in-use' || attempt >= 10) throw reason;
    // The movie's native ticket may have a short release delay. A remaining
    // preview or a competing view is never ignored.
    await api.wait();
    continue;
   }
   // A successful native rename is irreversible. Do not retry native cleanup
   // when persisting a fallback fails. A newer applying intent always wins.
   if (signal.aborted || !sameSelection()) {
    // Committed native work cannot be undone. Do not write to the old scope
    // or terminate a pending newer selection; the current stage still wins.
    keepFallback = api.current() === before;
    return {outcome};
   }
   try {
    await api.clear();
   } catch {
    // Native has already committed the removal. Keep fallback presented and
    // let the caller refresh the catalog and report the persistence problem.
    keepFallback = true;
    return {outcome, fallbackNotSaved: true};
   }
   return {outcome};
  }
 } finally {
  signal.removeEventListener('abort', cancelQueuedCommit);
  if (!keepFallback) resume?.();
  await release();
 }
}
