import {useCallback, useState} from 'react';
import {ChevronDownIcon} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {
 DropdownMenu,
 DropdownMenuContent,
 DropdownMenuRadioGroup,
 DropdownMenuRadioItem,
 DropdownMenuTrigger
} from './index';

export function FilterOptionsMenu({
 value,
 onValueChange,
 options,
 label
}: {
 value: string;
 onValueChange: (value: string) => void;
 options: readonly {value: string; label: string}[];
 label: string;
}) {
 const [portal, setPortal] = useState<HTMLElement | null>(null);
 const captureTrigger = useCallback((element: HTMLButtonElement | null) => {
  setPortal(element?.closest<HTMLElement>('[data-sombra-select-portal]') ?? null);
 }, []);
 const selected = options.find(option => option.value === value)?.label;
 return (
  <DropdownMenu modal={false}>
   <DropdownMenuTrigger asChild>
    <Button
     ref={captureTrigger}
     type="button"
     variant="outline"
     size="sm"
     aria-label={label}
     className="w-full min-w-0 justify-between"
    >
     <span className="truncate">{selected ?? label}</span>
     <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
    </Button>
   </DropdownMenuTrigger>
   <DropdownMenuContent
    portalContainer={portal}
    align="start"
    collisionPadding={12}
    className="min-w-(--radix-dropdown-menu-trigger-width) animate-none!"
   >
    <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
     {options.map(option => (
      <DropdownMenuRadioItem key={option.value} value={option.value}>
       {option.label}
      </DropdownMenuRadioItem>
     ))}
    </DropdownMenuRadioGroup>
   </DropdownMenuContent>
  </DropdownMenu>
 );
}
