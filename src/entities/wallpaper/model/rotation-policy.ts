export const rotationIntervals = [5, 10, 30] as const;
export type RotationInterval = typeof rotationIntervals[number];
export type RotationEntry = {id: string; key: string};
export type RotationConfig = {
 enabled: boolean;
 interval: RotationInterval;
 mode: 'cycle' | 'shuffle';
 entries: RotationEntry[];
};
export const defaultRotation: RotationConfig = {enabled: false, interval: 10, mode: 'cycle', entries: []};

export function parseRotation(raw: string | null): RotationConfig {
 try {
  const value = JSON.parse(raw ?? 'null') as Partial<RotationConfig> | null;
  if (!value) return defaultRotation;
  const entries = new Map<string, RotationEntry>();
  for (const entry of Array.isArray(value.entries) ? value.entries : []) {
   if (typeof entry?.id === 'string' && /^[0-9]{1,20}$/.test(entry.id) &&
       typeof entry.key === 'string' && /^[a-f0-9]{64}$/.test(entry.key) && !entries.has(entry.id))
    entries.set(entry.id, {id: entry.id, key: entry.key});
  }
  return {
   enabled: value.enabled === true,
   interval: rotationIntervals.find(n => n === value.interval) ?? defaultRotation.interval,
   mode: value.mode === 'shuffle' ? 'shuffle' : 'cycle',
   entries: [...entries.values()]
  };
 } catch {
  return defaultRotation;
 }
}

export function eligibleRotation<T extends {id: string; rotationKey?: string}>(
 entries: readonly RotationEntry[], items: readonly T[]
) {
 const byId = new Map(items.map(item => [item.id, item]));
 return entries.flatMap(entry => {
  const candidate = byId.get(entry.id);
  return candidate?.rotationKey === entry.key ? [candidate] : [];
 });
}

export function nextRotation<T extends {id: string}>(
 items: readonly T[], mode: RotationConfig['mode'], cursor?: string, current?: string, random = Math.random
): T | undefined {
 if (items.length < 2) return;
 if (mode === 'shuffle') {
  const candidates = items.filter(item => item.id !== current && item.id !== cursor);
  const pool = candidates.length ? candidates : items.filter(item => item.id !== current);
  return pool[Math.floor(random() * pool.length)];
 }
 const index = items.findIndex(item => item.id === (cursor ?? current));
 for (let step = 1; step <= items.length; step++) {
  const next = items[(index + step) % items.length];
  if (next.id !== current) return next;
 }
}

/** At most one timer and one active tick. Resuming never replays missed intervals. */
export function startRotationTimer(delay: number, clock: {
 set: (callback: () => void, delay: number) => void;
 clear: () => void;
}, tick: (signal: AbortSignal) => Promise<void>, immediate = false) {
 const controller = new AbortController();
 const run = () => {
  if (controller.signal.aborted) return;
  void tick(controller.signal).catch(() => {}).finally(schedule);
 };
 const schedule = () => {
  if (controller.signal.aborted) return;
  clock.set(run, delay);
 };
 if (immediate) clock.set(run, 0);
 else schedule();
 return () => {
  controller.abort();
  clock.clear();
 };
}
