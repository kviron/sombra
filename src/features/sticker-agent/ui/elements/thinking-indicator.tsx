// Adapted from assistant-ui Elements (MIT).
import type {ComponentProps} from 'react';
import {cn} from '@/shared/lib/utils';
import {ShimmerLabel} from './surfaces';

export function ThinkingIndicator({
 label,
 className,
 ...props
}: Omit<ComponentProps<'span'>, 'children'> & {label: string}) {
 return (
  <span
   data-slot="thinking-indicator"
   className={cn('text-muted-foreground flex min-w-0 items-center gap-2 text-xs', className)}
   {...props}
  >
   <span aria-hidden="true" className="bg-primary size-1.5 shrink-0 rounded-full motion-safe:animate-pulse" />
   <ShimmerLabel key={label} className="min-w-0 wrap-anywhere">
    {label}
   </ShimmerLabel>
  </span>
 );
}
