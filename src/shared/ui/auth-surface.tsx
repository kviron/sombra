import {cn} from 'cn';
import type {ReactNode} from 'react';
import './auth-surface.css';

type Props = {
 headingId: string;
 children: ReactNode;
 pageClassName?: string;
 className?: string;
};

export function AuthSurface({headingId, children, pageClassName, className}: Props) {
 return (
  <main
   className={cn(
    'auth-form-page relative flex min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6 [@media(max-height:650px)]:py-3',
    pageClassName
   )}
  >
   <section
    aria-labelledby={headingId}
    className={cn(
     'auth-surface glass-raised m-auto w-full max-w-[440px] rounded-2xl p-5 sm:p-7 [@media(max-height:650px)]:py-4',
     className
    )}
   >
    {children}
   </section>
  </main>
 );
}
