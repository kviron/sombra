// Adapted from assistant-ui Elements (MIT).
import {useScrollLock} from '@assistant-ui/react';
import {ChevronRight} from 'lucide-react';
import {Collapsible} from 'radix-ui';
import {useRef, useState, type ReactNode} from 'react';
import {ThinkingIndicator} from './thinking-indicator';

export function RunActivity({
 status,
 statusLabel,
 entries
}: {
 status?: 'running' | 'requires-action' | 'complete' | 'cancelled' | 'error';
 statusLabel: string;
 entries: readonly {id: string; content: ReactNode}[];
}) {
 const [open, setOpen] = useState(false);
 const disclosure = useRef<HTMLDivElement>(null);
 const lockScroll = useScrollLock(disclosure, 160);
 const running = status === 'running';

 return (
  <div data-slot="run-activity" data-status={status} className="w-full min-w-0">
   {entries.length > 0 ? (
    <Collapsible.Root
     ref={disclosure}
     open={open}
     onOpenChange={next => {
      lockScroll();
      setOpen(next);
     }}
    >
     <Collapsible.Trigger
      type="button"
      aria-busy={running || undefined}
      className="group/run text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex max-w-full items-center gap-1.5 rounded-md px-1 py-1.5 text-left text-xs outline-none focus-visible:ring-2"
     >
      <ChevronRight
       aria-hidden="true"
       className="size-3.5 shrink-0 transition-transform group-data-[state=open]/run:rotate-90 motion-reduce:transition-none"
      />
      {running ? <ThinkingIndicator label={statusLabel} /> : <span>{statusLabel}</span>}
     </Collapsible.Trigger>
     <Collapsible.Content className="ps-2 pt-1 pb-1">
      <ol aria-label="Шаги инструментов" className="border-border flex min-w-0 flex-col gap-2 border-s ps-3">
       {entries.map(entry => (
        <li key={entry.id}>{entry.content}</li>
       ))}
      </ol>
     </Collapsible.Content>
    </Collapsible.Root>
   ) : running ? (
    <ThinkingIndicator label={statusLabel} aria-hidden="true" />
   ) : (
    <span className="text-muted-foreground text-xs">{statusLabel}</span>
   )}
   <span role="status" aria-atomic="true" className="sr-only">
    {statusLabel}
   </span>
  </div>
 );
}
