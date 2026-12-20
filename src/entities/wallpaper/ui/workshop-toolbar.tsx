import {useCallback, useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {LayoutGrid, Search} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {
 DropdownMenu,
 DropdownMenuContent,
 DropdownMenuRadioGroup,
 DropdownMenuRadioItem,
 DropdownMenuTrigger
} from '@/shared/ui/dropdown-menu';
import {Input} from '@/shared/ui/input';
import {TooltipLabel} from '@/shared/ui/tooltip';
import type {WorkshopColumns} from './workshop-card';

export type WorkshopToolbarSlots = {actions: HTMLElement | null; controls: HTMLElement | null};

export function WorkshopColumnsMenu({
 columns,
 onChange
}: {
 columns: WorkshopColumns;
 onChange: (value: WorkshopColumns) => void;
}) {
 const [portal, setPortal] = useState<HTMLElement | null>(null);
 const attachTrigger = useCallback((node: HTMLButtonElement | null) => {
  setPortal(node?.closest<HTMLElement>('[data-sombra-select-portal]') ?? null);
 }, []);
 return (
  <DropdownMenu modal={false}>
   <DropdownMenuTrigger asChild>
    <Button
     ref={attachTrigger}
     type="button"
     size="icon-sm"
     variant="ghost"
     aria-label="Колонки каталога"
     title={columns === 3 ? 'Колонки каталога: 3' : 'Колонки каталога: 4'}
    >
     <LayoutGrid aria-hidden="true" />
    </Button>
   </DropdownMenuTrigger>
   <DropdownMenuContent align="end" portalContainer={portal} className="z-[159] animate-none!">
    <DropdownMenuRadioGroup
     value={String(columns)}
     onValueChange={value => {
      if (value === '3' || value === '4') onChange(value === '3' ? 3 : 4);
     }}
    >
     <DropdownMenuRadioItem value="3">3 колонки</DropdownMenuRadioItem>
     <DropdownMenuRadioItem value="4">4 колонки</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
   </DropdownMenuContent>
  </DropdownMenu>
 );
}

export function WorkshopSearchDisclosure({
 container,
 open,
 onOpenChange,
 label,
 placeholder,
 value,
 applied,
 onChange,
 onSubmit,
 submitDisabled
}: {
 container?: HTMLElement | null;
 open: boolean;
 onOpenChange: (open: boolean) => void;
 label: string;
 placeholder: string;
 value: string;
 applied?: boolean;
 onChange: (value: string) => void;
 onSubmit?: () => void;
 submitDisabled?: boolean;
}) {
 const id = useId();
 const trigger = useRef<HTMLButtonElement>(null);
 const input = useRef<HTMLInputElement>(null);
 const toggleLabel = open ? 'Скрыть поиск обоев' : 'Открыть поиск обоев';
 useEffect(() => {
  if (open) input.current?.focus();
 }, [container, open]);

 const toggle = (
  <TooltipLabel content={toggleLabel}>
   <Button
    ref={trigger}
    type="button"
    size="icon-sm"
    variant={open || applied ? 'secondary' : 'ghost'}
    aria-label={toggleLabel}
    aria-expanded={open}
    aria-controls={id}
    onClick={() => onOpenChange(!open)}
   >
    <Search aria-hidden="true" />
   </Button>
  </TooltipLabel>
 );

 const controls = (
  <div className="flex min-w-0 items-center justify-end gap-1">
   <form
    id={id}
    data-workshop-search-field
    hidden={!open}
    className={
     open ? 'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 min-w-0 flex-1' : 'hidden'
    }
    role="search"
    onSubmit={event => {
     event.preventDefault();
     if (!submitDisabled) onSubmit?.();
    }}
    onKeyDown={event => {
     if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      trigger.current?.focus();
     }
    }}
   >
    <Input
     ref={input}
     type="search"
     aria-label={label}
     placeholder={placeholder}
     value={value}
     maxLength={100}
     onChange={event => onChange(event.currentTarget.value)}
     className="h-8 min-w-0 px-2"
    />
   </form>
   {toggle}
  </div>
 );
 return container ? createPortal(controls, container) : controls;
}
