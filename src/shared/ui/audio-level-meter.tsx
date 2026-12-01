import {cn} from '@/shared/lib';

/** Presentational audio meter; capture and analysis belong to the caller. */
export function AudioLevelMeter({level, className}: {level: number; className?: string}) {
 const value = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
 const bars = 48;
 return (
  <div
   role="meter"
   aria-label="Уровень микрофона"
   aria-valuemin={0}
   aria-valuemax={100}
   aria-valuenow={Math.round(value * 100)}
   className={cn('flex h-6 w-full items-stretch gap-[3px]', className)}
  >
   {Array.from({length: bars}, (_, index) => (
    <span
     key={index}
     aria-hidden="true"
     data-active={index < Math.ceil(value * bars) || undefined}
     className="bg-muted-foreground/30 min-w-0 flex-1 rounded-full"
     style={index < Math.ceil(value * bars) ? {backgroundColor: `hsl(${35 + index * 0.7} 95% 60%)`} : undefined}
    />
   ))}
  </div>
 );
}
