import {X} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import {Button} from './button';
import {TooltipLabel} from './tooltip';

export function MediaTransferIndicator({
 label,
 percent,
 cancel
}: {
 label: string;
 percent?: number;
 cancel?: {label: string; onClick: () => void};
}) {
 return (
  <div className="relative grid size-11 place-items-center rounded-full bg-black/80 text-white">
   {cancel && (
    <TooltipLabel content={cancel.label}>
     <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={cancel.label}
      className="pointer-events-auto size-11 cursor-pointer rounded-full text-white hover:bg-black hover:text-white focus-visible:ring-white"
      onClick={event => {
       event.stopPropagation();
       cancel.onClick();
      }}
     >
      <X aria-hidden="true" size={17} />
     </Button>
    </TooltipLabel>
   )}
   <div className="pointer-events-none absolute inset-0" role="progressbar" aria-label={label} aria-valuenow={percent}>
    <svg
     aria-hidden="true"
     viewBox="0 0 44 44"
     className={cn(
      'size-full -rotate-90 fill-none stroke-current',
      percent === undefined && 'motion-safe:animate-spin'
     )}
    >
     <circle cx="22" cy="22" r="18" strokeWidth="2" opacity=".34" />
     <circle
      cx="22"
      cy="22"
      r="18"
      strokeWidth="2"
      pathLength="100"
      strokeDasharray={percent === undefined ? '27 100' : `${percent} 100`}
      strokeLinecap={percent === 0 ? undefined : 'round'}
     />
    </svg>
   </div>
  </div>
 );
}
