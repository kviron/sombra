// Adapted from assistant-ui Elements (MIT). RunActivity owns the disclosure.
import type {LucideIcon} from 'lucide-react';
import {ShimmerLabel} from './surfaces';

export type TimelineStep = {
 id: string;
 label: string;
 chip: string;
 icon: LucideIcon;
 status: 'running' | 'done' | 'error' | 'interrupted';
};

export function ToolTimeline({steps}: {steps: readonly TimelineStep[]}) {
 return (
  <ol
   data-slot="tool-timeline"
   aria-label="Шаги инструментов"
   className="border-border flex flex-col gap-2.5 border-s ps-3"
  >
   {steps.map(({id, label, chip, icon: Icon, status}) => (
    <li key={id} data-step-status={status} className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
     <Icon aria-hidden className="size-3.5 shrink-0" />
     <ShimmerLabel active={status === 'running'} className="min-w-0 wrap-anywhere">
      {label}
     </ShimmerLabel>
     <span
      data-error={status === 'error'}
      className="bg-foreground/[0.06] data-[error=true]:text-destructive rounded-md px-1.5 py-0.5 text-[11px]"
     >
      {chip}
     </span>
    </li>
   ))}
  </ol>
 );
}
