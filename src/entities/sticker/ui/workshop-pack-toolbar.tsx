import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Search, X} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';

export function WorkshopPackToolbar({
 query,
 onQueryChange,
 children
}: {
 query: string;
 onQueryChange: (query: string) => void;
 children: ReactNode;
}) {
 const [searching, setSearching] = useState(false);
 const input = useRef<HTMLInputElement>(null);
 const toggle = useRef<HTMLButtonElement>(null);

 useEffect(() => {
  if (searching) input.current?.focus();
 }, [searching]);

 function closeSearch() {
  setSearching(false);
  onQueryChange('');
  toggle.current?.focus();
 }

 return (
  <div
   className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2"
   onKeyDown={event => {
    if (searching && event.key === 'Escape') {
     event.preventDefault();
     event.stopPropagation();
     closeSearch();
    }
   }}
  >
   <div className="relative min-w-0">
    <div
     inert={searching}
     className={cn('grid transition-opacity motion-reduce:transition-none', searching && 'opacity-0')}
    >
     {children}
    </div>
    <div
     inert={!searching}
     className={cn(
      'absolute inset-y-0 right-0 rounded-lg transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none',
      searching ? 'w-full opacity-100' : 'w-0 overflow-hidden opacity-0'
     )}
    >
     <Input
      ref={input}
      type="search"
      aria-label="Поиск стикерпаков"
      placeholder="Поиск наборов"
      className="sticker-workshop-inset h-full rounded-lg text-xs md:text-xs"
      value={query}
      onChange={event => onQueryChange(event.target.value)}
     />
    </div>
   </div>
   <Button
    ref={toggle}
    type="button"
    size="icon-sm"
    variant="outline"
    aria-expanded={searching}
    aria-label={searching ? 'Закрыть поиск' : 'Поиск стикерпаков'}
    onClick={searching ? closeSearch : () => setSearching(true)}
   >
    {searching ? <X /> : <Search />}
   </Button>
  </div>
 );
}
