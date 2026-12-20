import type {ComponentProps} from 'react';
import {Popover as Primitive} from 'radix-ui';
import {cn} from '@/shared/lib';

export function Popover(props: ComponentProps<typeof Primitive.Root>) {
 return <Primitive.Root {...props} />;
}
export function PopoverTrigger(props: ComponentProps<typeof Primitive.Trigger>) {
 return <Primitive.Trigger data-slot="popover-trigger" {...props} />;
}
export function PopoverAnchor(props: ComponentProps<typeof Primitive.Anchor>) {
 return <Primitive.Anchor data-slot="popover-anchor" {...props} />;
}
export function PopoverContent({
 className,
 align = 'center',
 sideOffset = 4,
 ...props
}: ComponentProps<typeof Primitive.Content>) {
 return (
  <Primitive.Portal>
   <Primitive.Content
    data-slot="popover-content"
    align={align}
    sideOffset={sideOffset}
    className={cn(
     'glass-raised border-glass-line text-popover-foreground z-50 w-72 rounded-md border p-4 shadow-md outline-none',
     className
    )}
    {...props}
   />
  </Primitive.Portal>
 );
}
