import {ComposerPrimitive} from '@assistant-ui/react';
import {useMemo} from 'react';
import {
 composerTrigger,
 formatter,
 suggestionAdapter,
 type ComposerSuggestion
} from '@/shared/lib/composer-suggestions';

export function ComposerCommandMenu({
 commands,
 enabled,
 label,
 heading,
 onExecute
}: {
 commands: ComposerSuggestion[];
 enabled: boolean;
 label: string;
 heading?: string;
 onExecute?: (item: {id: string}) => void;
}) {
 const adapter = useMemo(() => suggestionAdapter(commands, enabled), [commands, enabled]);
 return (
  <ComposerPrimitive.TriggerPopover
   char="/"
   matcher={composerTrigger}
   adapter={adapter}
   className="sombra-composer-menu sombra-menu-surface sombra-picker-material absolute inset-x-0 bottom-[calc(100%+12px)] z-40 max-h-[min(340px,50vh)] min-w-0 overflow-auto p-2 shadow-lg"
   data-slot="command-menu-content"
   aria-label={label}
  >
   <ComposerPrimitive.TriggerPopover.Action formatter={formatter} onExecute={item => onExecute?.(item)} />
   <ComposerPrimitive.TriggerPopoverItems>
    {items => (
     <>
      <p className="text-muted-foreground m-[4px_8px_8px] text-[12px]">{heading ?? label}</p>
      {items.length ? (
       items.map(item => (
        <ComposerPrimitive.TriggerPopoverItem
         key={item.id}
         item={item}
         tabIndex={-1}
         className="flex h-auto min-h-[54px] w-full items-center justify-start gap-2.5 rounded-[10px] bg-transparent px-3 py-2 text-left text-inherit"
         onMouseDown={event => event.preventDefault()}
        >
         <span className="flex min-w-0 flex-col items-start gap-0.5">
          <strong className="text-sm font-semibold wrap-anywhere whitespace-normal">{item.label}</strong>
          <small className="text-muted-foreground text-xs wrap-anywhere whitespace-normal">{item.description}</small>
         </span>
        </ComposerPrimitive.TriggerPopoverItem>
       ))
      ) : (
       <div className="text-muted-foreground p-3 text-sm">В этом чате нет подходящих команд</div>
      )}
     </>
    )}
   </ComposerPrimitive.TriggerPopoverItems>
  </ComposerPrimitive.TriggerPopover>
 );
}
