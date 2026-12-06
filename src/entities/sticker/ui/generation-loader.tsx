// Adapted from Assistant UI Elements under the MIT license (see the Elements LICENSE).
import {useEffect, useState} from 'react';
import {cn} from '@/shared/lib/utils';

export function GenerationLoader() {
 const [pixelOffset, setPixelOffset] = useState(0);
 useEffect(() => {
  const timer = setInterval(() => setPixelOffset(offset => (offset + 1) % 9), 360);
  return () => clearInterval(timer);
 }, []);

 return (
  <div
   data-slot="generation-loader"
   role="status"
   className="flex aspect-square w-full max-w-44 flex-col items-center justify-center gap-2"
  >
   <div aria-hidden className="grid grid-cols-3 gap-1">
    {Array.from({length: 9}, (_, index) => {
     const active = (index * 2 + pixelOffset) % 9 < 3;

     return (
      <span
       key={index}
       className={cn(
        'bg-primary size-2 transition-opacity duration-300 motion-reduce:transition-none',
        'rounded-full motion-reduce:opacity-70',
        active ? 'opacity-90' : 'opacity-15'
       )}
      />
     );
    })}
   </div>
   <span className="text-muted-foreground text-xs motion-safe:animate-pulse">Генерация</span>
  </div>
 );
}
