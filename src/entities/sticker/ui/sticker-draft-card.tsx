import {Pencil, Save, Trash2} from 'lucide-react';
import {useRef, useState, type ComponentProps, type MouseEvent} from 'react';
import {EntityContextMenu} from '@/shared/ui/entity-context-menu';
import {Checkbox} from '@/shared/ui/checkbox';
import type {PackStickerDraft} from '../model/sticker-draft-store';
import {GenerationLoader} from './generation-loader';

export function StickerDraftCard({
 draft,
 onSave,
 onDiscard,
 disabled,
 selected,
 onSelectedChange,
 onSelectCard,
 onEdit,
 contextActions
}: {
 draft: PackStickerDraft;
 disabled?: boolean;
 selected?: boolean;
 contextActions?: ComponentProps<typeof EntityContextMenu>['actions'];
 onEdit?: (trigger: HTMLElement) => void;
 onSelectCard?: (event: MouseEvent<HTMLElement>) => void;
 onSelectedChange?: (selected: boolean) => void;
 onDiscard?: (draft: PackStickerDraft) => Promise<void>;
 onSave: (draft: PackStickerDraft) => Promise<void>;
}) {
 const card = useRef<HTMLElement>(null);
 const pending = useRef(false);
 const [pendingAction, setPendingAction] = useState(false);
 const busy = disabled || pendingAction;
 const [error, setError] = useState('');
 async function act(action: 'save' | 'discard') {
  if (disabled || pending.current) return;
  pending.current = true;
  setPendingAction(true);
  setError('');
  try {
   if (action === 'save') await onSave(draft);
   else await onDiscard?.(draft);
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Не удалось выполнить действие.');
  } finally {
   pending.current = false;
   setPendingAction(false);
  }
 }
 return (
  <EntityContextMenu
   actions={
    contextActions ?? [
     {label: 'Сохранить', icon: Save, disabled: busy, onSelect: () => void act('save')},
     ...(onEdit
      ? [
         {
          label: 'Редактировать',
          icon: Pencil,
          disabled: busy,
          onSelect: () => {
           if (card.current) onEdit(card.current);
          }
         }
        ]
      : []),
     ...(onDiscard
      ? [{label: 'Удалить черновик', icon: Trash2, disabled: busy, onSelect: () => void act('discard')}]
      : [])
    ]
   }
  >
   <article
    ref={card}
    tabIndex={0}
    className="bg-muted dark:bg-card border-border data-[selected]:border-primary relative grid min-w-0 content-start justify-items-center gap-1 rounded-lg border p-2 text-center"
    data-slot="sticker-draft-card"
    data-selected={selected || undefined}
    onDoubleClick={event => {
     if (
      !busy &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.target instanceof Element &&
      !event.target.closest('button')
     )
      onEdit?.(event.currentTarget);
    }}
    onKeyDown={event => {
     if (!busy && event.target === event.currentTarget && event.key === 'Enter' && onEdit) {
      event.preventDefault();
      onEdit(event.currentTarget);
     }
    }}
    onClick={event => {
     if (!busy && event.target instanceof Element && !event.target.closest('button')) onSelectCard?.(event);
    }}
   >
    {onSelectedChange ? (
     <Checkbox
      className="bg-background absolute top-2 left-2 z-10"
      checked={selected}
      disabled={busy}
      onCheckedChange={value => onSelectedChange(value === true)}
      aria-label={`Выбрать черновик «${draft.name}»`}
     />
    ) : null}
    {draft.generating ? (
     <GenerationLoader />
    ) : (
     <img src={draft.image} alt="" className="aspect-square w-full max-w-44 object-contain" />
    )}
    <p className="w-full truncate text-xs font-medium" title={draft.name}>
     {draft.name}
    </p>
    {error && (
     <p role="alert" className="text-destructive text-xs wrap-anywhere">
      {error}
     </p>
    )}
   </article>
  </EntityContextMenu>
 );
}
