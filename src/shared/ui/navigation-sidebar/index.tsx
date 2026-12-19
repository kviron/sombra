import type {ComponentProps, ReactNode} from 'react';
import {cn} from '@/shared/lib/utils';
import {ResizableHandle, ResizablePanel} from '@/shared/ui/resizable';
import {sidePanelWidth} from './geometry';

export function NavigationSidebarPanel({
 navigation,
 footer,
 children,
 ...props
}: Omit<ComponentProps<typeof ResizablePanel>, 'defaultSize' | 'minSize' | 'maxSize' | 'groupResizeBehavior'> & {
 navigation?: ReactNode;
 footer?: ReactNode;
}) {
 return (
  <ResizablePanel
   {...props}
   defaultSize={sidePanelWidth(274)}
   minSize={sidePanelWidth(138)}
   maxSize={sidePanelWidth(480)}
   groupResizeBehavior="preserve-pixel-size"
  >
   <div data-slot="navigation-sidebar" className="flex h-full min-h-0 flex-col overflow-hidden">
    <div className="flex min-h-0 flex-1">
     {navigation}
     {children}
    </div>
    {footer}
   </div>
  </ResizablePanel>
 );
}

export function NavigationSidebarSurface({className, ...props}: ComponentProps<'aside'>) {
 return (
  <aside
   {...props}
   data-slot="navigation-sidebar-surface"
   className={cn('glass-panel glass-paper-pane flex min-w-0 flex-1 flex-col rounded-tl-lg', className)}
  />
 );
}

export function NavigationSidebarHandle({className, ...props}: ComponentProps<typeof ResizableHandle>) {
 return (
  <ResizableHandle
   {...props}
   className={cn('hover:bg-glass-line focus-visible:bg-glass-line bg-transparent', className)}
  />
 );
}
