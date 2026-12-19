import {useCallback, useState} from 'react';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from './primitives';

export function OptionsSelect({
 id,
 value,
 onValueChange,
 options,
 label,
 disabled,
 size,
 optionTooltips = true
}: {
 id?: string;
 value: string;
 onValueChange: (value: string) => void;
 options: readonly {value: string; label: string}[];
 label: string;
 disabled?: boolean;
 size?: 'default' | 'sm';
 optionTooltips?: boolean;
}) {
 // Radix reserves the empty string for clearing selection. Sombra uses it for the system default device.
 const prefix = 'value:';
 const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
 const anchor = useCallback((element: HTMLButtonElement | null) => {
  setPortalContainer(element?.closest<HTMLElement>('[data-sombra-select-portal]') ?? null);
 }, []);

 return (
  <Select
   disabled={disabled}
   value={prefix + value}
   onValueChange={next => {
    if (next.startsWith(prefix)) onValueChange(next.slice(prefix.length));
   }}
  >
   <SelectTrigger ref={anchor} id={id} size={size} aria-label={label} className="w-full min-w-0">
    <SelectValue placeholder={label} />
   </SelectTrigger>
   <SelectContent
    portalContainer={portalContainer}
    position="popper"
    align="start"
    collisionPadding={12}
    className="z-[200] max-w-[calc(100vw-24px)]"
   >
    <SelectGroup>
     {options.map(option => {
      const row = (
       <SelectItem key={option.value} value={prefix + option.value}>
        {option.label}
       </SelectItem>
      );
      return optionTooltips ? (
       <TooltipLabel content={option.label} key={option.value}>
        {row}
       </TooltipLabel>
      ) : (
       row
      );
     })}
    </SelectGroup>
   </SelectContent>
  </Select>
 );
}
