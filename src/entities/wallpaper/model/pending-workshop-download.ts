const ID = /^[1-9]\d{0,19}$/;
const TIME_TO_RETURN = 5 * 60_000;
const WATCH_WINDOW = 25_000;
const CHECK_EVERY = 4_000;
const MAX_CHECKS = 6;

type Timer = ReturnType<typeof setTimeout>;
type Context = {
 foreground: () => boolean;
 scan: (id: string, signal: AbortSignal) => Promise<boolean>;
 now?: () => number;
 later?: (callback: () => void, delay: number) => Timer;
 unschedule?: (timer: Timer) => void;
};
type Pending = {id: string; left: boolean; opened: boolean; until?: number; checks: number; handoff: Promise<void>};

// Steam still downloads the project. This only finds the selected ID in the existing local catalog.
export function watchWorkshopDownload({
 foreground,
 scan,
 now = Date.now,
 later = setTimeout,
 unschedule = clearTimeout
}: Context) {
 let pending: Pending | undefined;
 let lifetime: Timer | undefined;
 let timer: Timer | undefined;
 let running: AbortController | undefined;
 let closed = false;

 function clearTimer() {
  if (timer !== undefined) unschedule(timer);
  timer = undefined;
 }

 function clear() {
  pending = undefined;
  clearTimer();
  if (lifetime !== undefined) unschedule(lifetime);
  lifetime = undefined;
  running?.abort();
 }

 function schedule(delay = 0) {
  const job = pending;
  if (!job?.opened || !job.left || !foreground() || running || timer !== undefined) return;
  if (job.until === undefined) {
   job.until = now() + WATCH_WINDOW;
   if (lifetime !== undefined) unschedule(lifetime);
   lifetime = later(clear, WATCH_WINDOW);
  }
  if (job.checks >= MAX_CHECKS || now() + delay >= job.until) {
   clear();
   return;
  }
  timer = later(() => {
   timer = undefined;
   if (pending !== job || !foreground() || job.until === undefined || now() >= job.until) return;
   const controller = new AbortController();
   running = controller;
   job.checks += 1;
   void Promise.resolve()
    .then(() => !controller.signal.aborted && scan(job.id, controller.signal))
    .then(found => {
     if (!controller.signal.aborted && pending === job && found) clear();
    })
    .catch(() => {
     if (!controller.signal.aborted && pending === job) clear();
    })
    .finally(() => {
     running = undefined;
     schedule(pending === job ? CHECK_EVERY : 0);
    });
  }, delay);
 }

 return {
  handoff(id: string, open: () => Promise<void>): Promise<void> {
   if (closed || !ID.test(id)) return Promise.reject(new Error('Invalid Workshop item'));
   if (pending?.id === id) return pending.handoff;
   clear();
   const job: Pending = {id, opened: false, left: !foreground(), checks: 0, handoff: Promise.resolve()};
   pending = job;
   lifetime = later(clear, TIME_TO_RETURN);
   job.handoff = Promise.resolve()
    .then(open)
    .then(() => {
     if (pending !== job) return;
     job.opened = true;
     schedule();
    })
    .catch(error => {
     if (pending === job) clear();
     throw error;
    });
   return job.handoff;
  },
  leave() {
   if (!pending) return;
   pending.left = true;
   clearTimer();
   running?.abort();
  },
  enter() {
   schedule();
  },
  dispose() {
   closed = true;
   clear();
  }
 };
}
