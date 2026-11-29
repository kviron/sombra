import {cn} from '@/shared/lib';

export function SombraMark({className}: {className?: string}) {
 return (
  <img
   src="/sombra.svg"
   alt=""
   aria-hidden="true"
   width={512}
   height={512}
   className={cn('sombra-mark block size-6 shrink-0 object-contain', className)}
  />
 );
}
