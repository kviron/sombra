import type {ComponentProps} from 'react';
import {cn} from '@/shared/lib/utils';

// Empty-state composition follows shadcn/ui (https://ui.shadcn.com/docs/components/radix/empty).
export function Empty({className, ...props}: ComponentProps<'div'>) {
 return (
  <div
   data-slot="empty"
   className={cn('grid min-w-0 justify-items-center gap-4 rounded-lg p-6 text-center', className)}
   {...props}
  />
 );
}

export function EmptyHeader({className, ...props}: ComponentProps<'div'>) {
 return <div data-slot="empty-header" className={cn('grid justify-items-center gap-2', className)} {...props} />;
}

export function EmptyMedia({className, ...props}: ComponentProps<'div'>) {
 return (
  <div
   data-slot="empty-media"
   className={cn('bg-muted text-foreground grid size-9 place-items-center rounded-lg [&>svg]:size-4', className)}
   {...props}
  />
 );
}

export function EmptyTitle({className, ...props}: ComponentProps<'h3'>) {
 return <h3 data-slot="empty-title" className={cn('text-sm font-semibold tracking-tight', className)} {...props} />;
}

export function EmptyContent({className, ...props}: ComponentProps<'div'>) {
 return (
  <div
   data-slot="empty-content"
   className={cn('flex flex-wrap items-center justify-center gap-2', className)}
   {...props}
  />
 );
}
