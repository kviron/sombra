import {useId, type ComponentProps, type ReactNode} from 'react';
import {CircleHelp} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Label} from '@/shared/ui/label';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {cn} from '@/shared/lib';
import './settings-field.css';

export type SettingsFieldProps = Omit<ComponentProps<'div'>, 'children'> & {
 label: ReactNode;
 control: ReactNode;
 htmlFor?: string;
 description?: ReactNode;
 descriptionMode?: 'inline' | 'tooltip';
 descriptionLabel?: string;
 footer?: ReactNode;
};

/** A shared settings row with label/control slots and optional inline or tooltip help. */
export function SettingsField({
 label,
 control,
 htmlFor,
 description,
 descriptionMode = 'inline',
 descriptionLabel,
 footer,
 className,
 ...props
}: SettingsFieldProps) {
 const labelId = useId(),
  descriptionId = useId();
 const inline = Boolean(description) && descriptionMode === 'inline';
 return (
  <div data-slot="settings-field" className={cn('settings-field', className)} {...props}>
   <div
    data-slot="settings-field-row"
    role="group"
    aria-labelledby={labelId}
    aria-describedby={inline ? descriptionId : undefined}
   >
    <div data-slot="settings-field-label">
     <div className="flex min-w-0 items-center gap-1.5">
      <div id={labelId} className="min-w-0 text-sm font-medium">
       {htmlFor ? <Label htmlFor={htmlFor}>{label}</Label> : label}
      </div>
      {description && descriptionMode === 'tooltip' && (
       <TooltipLabel content={description}>
        <Button
         type="button"
         variant="ghost"
         size="icon-xs"
         className="text-muted-foreground"
         aria-label={descriptionLabel || (typeof label === 'string' ? `Подсказка: ${label}` : 'Подсказка к настройке')}
        >
         <CircleHelp className="size-4" />
        </Button>
       </TooltipLabel>
      )}
     </div>
     {inline && (
      <div id={descriptionId} className="text-muted-foreground mt-1 text-[13px] leading-normal">
       {description}
      </div>
     )}
    </div>
    <div data-slot="settings-field-control">{control}</div>
    {footer && <div data-slot="settings-field-footer">{footer}</div>}
   </div>
  </div>
 );
}
