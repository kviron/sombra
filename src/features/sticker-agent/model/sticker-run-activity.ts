import type {StickerAgentState} from '@/shared/types';

type TraceStep = StickerAgentState['steps'][number];
export type StickerRunStatus = 'running' | 'requires-action' | 'complete' | 'cancelled' | 'error';
export type StickerStepStatus = TraceStep['status'] | 'interrupted';
export type StickerActivityStep = {id: string; name: string; status: StickerStepStatus};

export function stickerRunStatus(active?: StickerAgentState, failed = false): StickerRunStatus | undefined {
 if (active?.status === 'running' || active?.status === 'cancelled') return active.status;
 if (active?.proposedPrompt) return 'requires-action';
 if (failed || active?.status === 'error') return 'error';
 return active ? 'complete' : undefined;
}

export function stickerActivitySteps(steps: readonly TraceStep[], running: boolean): StickerActivityStep[] {
 const events: StickerActivityStep[] = [];
 const pending = new Map<string, number>();
 steps.forEach(({name, status}, index) => {
  const start = pending.get(name);
  if (status !== 'running' && start !== undefined) {
   events[start] = {...events[start], status};
   pending.delete(name);
   return;
  }
  if (status === 'running') pending.set(name, events.length);
  events.push({id: String(index), name, status});
 });
 return running
  ? events
  : events.map(event => (event.status === 'running' ? {...event, status: 'interrupted'} : event));
}
