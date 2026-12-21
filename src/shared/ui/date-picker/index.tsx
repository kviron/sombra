import {CalendarDays} from 'lucide-react';
import {Popover} from 'radix-ui';
import {useRef, useState, type ComponentProps} from 'react';
import {DayPicker, useDayPicker, type MonthCaptionProps} from 'react-day-picker';
import {ru} from 'react-day-picker/locale';
import {Button, buttonVariants} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {TooltipLabel} from '@/shared/ui/tooltip';

type Props = Pick<
 ComponentProps<'input'>,
 'id' | 'name' | 'autoComplete' | 'disabled' | 'value' | 'defaultValue' | 'onChange'
> & {min: string; max: string};

const localDate = (iso: string) => new Date(iso + 'T00:00:00');
const arrow = buttonVariants({variant: 'ghost', size: 'icon-sm'});

function MonthCaption({calendarMonth: {date}}: MonthCaptionProps) {
 const {
  goToMonth,
  dayPickerProps: {startMonth, endMonth}
 } = useDayPicker();
 const year = date.getFullYear();
 return (
  <div className="flex h-7 items-center justify-center gap-2">
   <span role="status" className="font-medium capitalize">
    {date.toLocaleString('ru', {month: 'long'})}
   </span>
   <Input
    key={year}
    aria-label="Год"
    className="h-7 w-16 px-1 text-center tabular-nums"
    defaultValue={year}
    inputMode="numeric"
    onFocus={event => event.currentTarget.select()}
    onKeyDown={event => {
     if (event.key === 'Enter') {
      event.preventDefault();
      const calendar = event.currentTarget.closest('[role="dialog"]');
      event.currentTarget.blur();
      requestAnimationFrame(() => calendar?.querySelector<HTMLElement>('td button[tabindex="0"]')?.focus());
     }
    }}
    onBlur={({currentTarget: field}) => {
     const target = Number(field.value);
     field.value = String(year);
     if (!Number.isInteger(target) || target === year || !startMonth || !endMonth) return;
     if (target < startMonth.getFullYear() || target > endMonth.getFullYear()) return;
     const next = new Date(date);
     next.setFullYear(target);
     goToMonth(next > endMonth ? endMonth : next < startMonth ? startMonth : next);
    }}
   />
  </div>
 );
}

export function DatePicker({min, max, ...props}: Props) {
 const input = useRef<HTMLInputElement>(null);
 const [open, setOpen] = useState(false);
 const [selected, setSelected] = useState<Date>();
 function toggle(next: boolean) {
  const value = input.current?.value;
  if (next) setSelected(value ? localDate(value) : undefined);
  setOpen(next);
 }
 function choose(date?: Date) {
  const field = input.current;
  if (!field) return;
  // Keep the native field and React form change handling in sync without UTC date shifts.
  const utc = new Date(0);
  if (date) utc.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  field.valueAsNumber = date ? utc.getTime() : NaN;
  field.dispatchEvent(new Event('input', {bubbles: true}));
  setOpen(false);
 }
 const startMonth = localDate(min),
  endMonth = localDate(max),
  today = new Date();
 today.setHours(0, 0, 0, 0);
 return (
  <Popover.Root open={open} onOpenChange={toggle}>
   <div className="relative w-full min-w-0">
    <Input
     {...props}
     type="date"
     ref={input}
     min={min}
     max={max}
     className="border-glass-line bg-(--glass-inset) pr-9 dark:bg-(--glass-inset) [&::-webkit-calendar-picker-indicator]:hidden"
     onKeyDown={event => {
      if (event.key === ' ' || (event.altKey && event.key === 'ArrowDown')) {
       event.preventDefault();
       toggle(true);
      }
     }}
    />
    <TooltipLabel content="Открыть календарь">
     <Popover.Trigger asChild>
      <Button
       type="button"
       disabled={props.disabled}
       variant="ghost"
       size="icon-sm"
       className="absolute top-1/2 right-0.5 -translate-y-1/2"
       aria-label="Открыть календарь"
      >
       <CalendarDays />
      </Button>
     </Popover.Trigger>
    </TooltipLabel>
   </div>
   <Popover.Portal>
    <Popover.Content
     align="end"
     sideOffset={6}
     collisionPadding={8}
     aria-label="Выбор даты"
     className="glass-raised glass-readable border-glass-line text-popover-foreground z-[1300] max-h-(--radix-popover-content-available-height) w-[min(18rem,calc(100vw-1rem))] overflow-auto rounded-xl border p-3 text-sm shadow-lg outline-none"
     onOpenAutoFocus={event => event.preventDefault()}
    >
     <DayPicker
      mode="single"
      autoFocus
      required
      locale={ru}
      selected={selected}
      defaultMonth={selected}
      onSelect={choose}
      startMonth={startMonth}
      endMonth={endMonth}
      disabled={[{before: startMonth}, {after: endMonth}]}
      components={{MonthCaption}}
      classNames={{
       root: 'relative',
       nav: 'pointer-events-none absolute inset-x-0 top-0 flex justify-between',
       button_previous: arrow + ' pointer-events-auto',
       button_next: arrow + ' pointer-events-auto',
       chevron: 'size-4 fill-current',
       month_grid: 'mt-2 w-full table-fixed text-center',
       weekday: 'text-muted-foreground h-7 text-xs font-medium',
       day_button:
        'size-full aspect-square rounded-lg tabular-nums hover:bg-(--glass-inset-hover) focus-visible:ring-2 focus-visible:ring-ring outline-none disabled:pointer-events-none disabled:opacity-35',
       today: 'text-primary font-bold underline underline-offset-4',
       selected: '[&>button]:bg-primary [&>button]:text-primary-foreground'
      }}
     />
     <div className="border-glass-line mt-2 flex justify-between border-t pt-2">
      <Button type="button" variant="ghost" size="sm" onClick={() => choose()}>
       Очистить
      </Button>
      <Button
       type="button"
       variant="ghost"
       size="sm"
       disabled={today < startMonth || today > endMonth}
       onClick={() => choose(today)}
      >
       Сегодня
      </Button>
     </div>
    </Popover.Content>
   </Popover.Portal>
  </Popover.Root>
 );
}
