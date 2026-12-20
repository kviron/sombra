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
 triggerContainer,
 label,
 placeholder,
 value,
 applied,
 onChange,
 onSubmit,
 submitDisabled
}: {
 triggerContainer?: HTMLElement | null;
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
 const [open, setOpen] = useState(false);
 const toggleLabel = open ? 'Скрыть поиск обоев' : 'Открыть поиск обоев';
 useEffect(() => {
  if (open) input.current?.focus();
 }, [open]);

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
    onClick={() => setOpen(value => !value)}
   >
    <Search aria-hidden="true" />
   </Button>
  </TooltipLabel>
 );

 return (
  <>
   {triggerContainer ? createPortal(toggle, triggerContainer) : toggle}
   <form
    id={id}
    data-workshop-search-field
    hidden={!open}
    className={open ? 'flex min-w-0 flex-wrap items-center gap-2' : 'hidden'}
    role="search"
    onSubmit={event => {
     event.preventDefault();
     if (!submitDisabled) onSubmit?.();
    }}
    onKeyDown={event => {
     if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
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
     className="min-w-32 flex-1"
    />
    {onSubmit && (
     <Button type="submit" size="sm" disabled={submitDisabled}>
      Найти
     </Button>
    )}
   </form>
  </>
 );
}
