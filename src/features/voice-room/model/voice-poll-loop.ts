/** Push is only a wake hint: keep a single cursor owner and fallback heartbeat. */
const wakeFloorMs = 50;
type Options = {
 poll: () => Promise<void>;
 interval: (normal: number) => number;
 normal: () => number;
 isCurrent: () => boolean;
 now?: () => number;
};

export function createVoicePollLoop({poll, interval, normal, isCurrent, now = () => performance.now()}: Options) {
 let stopped = false;
 let running = false;
 let pending = false;
 let lastCompleted: number | undefined;
 let timer: ReturnType<typeof setTimeout> | undefined;
 let due = Infinity;

 function stop() {
  stopped = true;
  pending = false;
  clearTimeout(timer);
  timer = undefined;
 }
 function active() {
  if (stopped) return false;
  if (!isCurrent()) {
   stop();
   return false;
  }
  return true;
 }
 function schedule(delay: number) {
  if (!active()) return;
  const target = now() + delay;
  if (timer !== undefined && due <= target) return;
  clearTimeout(timer);
  due = target;
  timer = setTimeout(() => {
   timer = undefined;
   void run();
  }, delay);
 }
 function wake() {
  if (!active()) return;
  pending = true;
  if (running) return;
  // Never bring a poll forward into the presence retry backoff.
  const delay = Math.max(0, (lastCompleted ?? now() - wakeFloorMs) + interval(wakeFloorMs) - now());
  schedule(delay);
 }
 async function run() {
  if (!active() || running) return;
  running = true;
  pending = false;
  try {
   // The transport performs error handling as part of this single request.
   await poll();
  } finally {
   running = false;
   lastCompleted = now();
   if (active()) schedule(interval(pending ? wakeFloorMs : normal()));
  }
 }
 return {
  start() {
   if (timer === undefined && !running && lastCompleted === undefined) void run();
  },
  wake,
  stop
 };
}
