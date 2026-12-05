import * as React from 'react';
import type {VariantProps} from 'class-variance-authority';
import {cn} from 'cn';
import {Slot} from 'radix-ui';
import {LoaderCircle} from 'lucide-react';

import {buttonVariants} from './button.variants';

type ButtonProps = React.ComponentProps<'button'> &
 VariantProps<typeof buttonVariants> &
 (
  {asChild?: false; isLoading?: boolean; loadingText?: string} | {asChild: true; isLoading?: never; loadingText?: never}
 );

function Button({
 className,
 variant = 'default',
 size = 'default',
 asChild = false,
 isLoading,
 loadingText,
 disabled,
 children,
 'aria-busy': ariaBusy,
 ...props
}: ButtonProps) {
 const Comp = asChild ? Slot.Root : 'button';

 return (
  <Comp
   data-slot="button"
   data-variant={variant}
   data-size={size}
   data-loading={isLoading || undefined}
   className={cn(buttonVariants({variant, size, className}))}
   disabled={disabled || isLoading}
   aria-busy={isLoading || ariaBusy}
   {...props}
  >
   {isLoading === undefined ? (
    children
   ) : (
    <span className="grid min-w-0 items-center gap-[inherit]">
     <span
      className={cn(
       'col-start-1 row-start-1 flex min-w-0 items-center justify-center gap-[inherit]',
       isLoading && 'opacity-0'
      )}
     >
      {children}
     </span>
     <span
      aria-hidden="true"
      className={cn(
       'col-start-1 row-start-1 flex items-center justify-center gap-[inherit]',
       !isLoading && 'invisible'
      )}
     >
      <LoaderCircle className="motion-safe:animate-spin" />
      {loadingText}
     </span>
    </span>
   )}
  </Comp>
 );
}

export {Button, buttonVariants};
