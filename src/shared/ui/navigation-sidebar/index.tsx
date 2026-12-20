import type {ComponentProps, ReactNode} from 'react';
import {cn} from '@/shared/lib/utils';
import {ResizableHandle, ResizablePanel} from '@/shared/ui/resizable';
import {sidePanelWidth} from './geometry';
import './navigation-sidebar.css';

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
   <NavigationSidebarShell navigation={navigation} footer={footer}>
    {children}
   </NavigationSidebarShell>
  </ResizablePanel>
 );
}

/** One material across the icon rail, list, and footer on every chat/workshop route. */
export function NavigationSidebarShell({
 navigation,
 footer,
 children
}: {
 navigation?: ReactNode;
 footer?: ReactNode;
 children: ReactNode;
}) {
 return (
  <div
   data-slot="navigation-sidebar"
   className="glass-panel glass-paper-pane relative ms-1.5 flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl max-[480px]:ms-1"
  >
   <div data-slot="navigation-sidebar-columns" className="flex min-h-0 min-w-0 flex-1">
    {navigation}
    {children}
   </div>
   {footer && (
    <div data-slot="navigation-sidebar-footer" className="relative z-[1] min-w-0 shrink-0">
     {footer}
    </div>
   )}
  </div>
 );
}

export function NavigationSidebarSurface({className, ...props}: ComponentProps<'aside'>) {
 return (
  <aside
   {...props}
   data-slot="navigation-sidebar-surface"
   className={cn('flex min-w-0 flex-1 flex-col bg-transparent', className)}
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
