import {Tabs, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {useId, useState} from 'react';
import {Dialog as RadixDialog} from 'radix-ui';
import {LoaderCircle, Search, X, MessageCircle} from 'lucide-react';
import {type ChatState, type Dialog, type User} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {Checkbox} from '@/shared/ui/checkbox';
import {Input} from '@/shared/ui/input';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {UserRow} from '@/entities/user';
import {useNewDialog} from '../model/use-new-dialog';
import './new-dialog-dialog.css';

export type NewDialogDialogProps = {
 state: ChatState;
 onClose: () => void;
 onCreated: (dialog: Dialog) => void;
 refresh: () => Promise<unknown>;
};

// The checkbox is a sibling, never a button nested in the common user row.
function SelectionRow({
 user,
 checked,
 disabled,
 friend,
 onChange
}: {
 user: User;
 checked: boolean;
 disabled: boolean;
 friend: boolean;
 onChange: () => void;
}) {
 return (
  <div
   className="hover:bg-accent data-[selected=true]:bg-accent flex min-w-0 items-center gap-2 rounded-lg pr-3"
   data-selected={checked || undefined}
  >
   <button
    type="button"
    className="min-w-0 flex-1 cursor-pointer rounded-lg border-0 bg-transparent px-0 py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50"
    disabled={disabled}
    onClick={onChange}
    aria-pressed={checked}
    aria-label={`${checked ? 'Убрать' : 'Выбрать'}: ${user.name}`}
   >
    <UserRow
     identity={user}
     menu={false}
     selected={checked}
     subtitle={user.bot ? 'Бот · только личный диалог' : friend ? 'В друзьях' : 'Общая группа'}
    />
   </button>
   <Checkbox checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={`Выбрать: ${user.name}`} />
  </div>
 );
}

export function NewDialogDialog({state, onClose, onCreated, refresh}: NewDialogDialogProps) {
 const id = useId();
 const [group, setGroup] = useState(false);
 const {
  query,
  selected,
  name,
  busy,
  error,
  created,
  selectedUsers,
  people,
  locked,
  limitNote,
  emptyText,
  errorText,
  submitLabel,
  isFriend,
  unavailable,
  isSubmitting,
  actions
 } = useNewDialog({state, refresh, onCreated});

 const visible = group ? people.filter(user => !user.bot) : people;
 return (
  <RadixDialog.Root
   open
   onOpenChange={open => {
    if (!open && !isSubmitting()) onClose();
   }}
  >
   <RadixDialog.Portal>
    <DialogBackdrop className="new-dialog-overlay z-[110]" />
    <DialogSurface className="new-dialog-dialog fixed top-1/2 left-1/2 z-[111] flex max-h-[calc(100dvh_-_32px)] w-[min(480px,calc(100vw_-_32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden">
     <header className="new-dialog-header flex items-start justify-between gap-4 px-6 pt-6 pb-4">
      <div>
       <RadixDialog.Title className="m-0 text-xl leading-[1.4] font-[650]">Новый чат</RadixDialog.Title>
       <RadixDialog.Description className="text-muted-foreground m-0 mt-1 text-sm leading-normal">
        {group ? 'Выберите минимум двух участников.' : 'Нажмите на имя, чтобы открыть переписку.'}
       </RadixDialog.Description>
      </div>
      <RadixDialog.Close asChild>
       <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 shrink-0"
        disabled={busy}
        aria-label="Закрыть"
       >
        <X size={20} />
       </Button>
      </RadixDialog.Close>
     </header>
     <Tabs
      className="px-6 pb-3"
      value={group ? 'group' : 'direct'}
      onValueChange={value => {
       if (locked) return;
       actions.clearSelection();
       setGroup(value === 'group');
      }}
     >
      <TabsList aria-label="Тип чата">
       <TabsTrigger disabled={locked} value="direct">
        Написать лично
       </TabsTrigger>
       <TabsTrigger disabled={locked} value="group">
        Групповой чат
       </TabsTrigger>
      </TabsList>
     </Tabs>
     <form
      className="new-dialog-form flex min-h-0 flex-1 flex-col"
      onSubmit={event => {
       event.preventDefault();
       if (created || (group && selected.length >= 2)) actions.submit();
       else if (!group && visible.length === 1) actions.write(visible[0].id);
      }}
      aria-busy={busy}
     >
      <div className="new-dialog-body min-h-0 overflow-y-auto overscroll-contain px-6 pb-4">
       <div className="new-dialog-search [&>svg]:text-muted-foreground relative [&>svg]:pointer-events-none [&>svg]:absolute [&>svg]:top-[11px] [&>svg]:left-3">
        <Search size={18} aria-hidden="true" />
        <Input
         autoFocus
         aria-label="Поиск по имени"
         placeholder="Поиск по имени"
         value={query}
         onChange={event => actions.setQuery(event.target.value)}
         disabled={locked}
        />
       </div>
       {group && selectedUsers.length > 0 && (
        <ul className="new-dialog-chips mt-4 flex list-none flex-wrap gap-2 p-0" aria-label="Выбранные участники">
         {selectedUsers.map(user => (
          <li key={user.id} className="max-w-full min-w-0">
           <Button
            type="button"
            variant="secondary"
            className="new-dialog-chip"
            disabled={locked}
            onClick={() => actions.toggle(user.id)}
            aria-label={`Убрать: ${user.name}`}
           >
            <UserAvatar user={user} size="xs" presence={false} decorative decoration={user.decorations?.avatar} />
            <span>{user.name}</span>
            <X size={14} aria-hidden="true" />
           </Button>
          </li>
         ))}
        </ul>
       )}
       {group && (
        <p
         className="new-dialog-count text-muted-foreground mt-4 mb-2 text-xs leading-normal"
         id={`${id}-limit`}
         aria-live="polite"
        >
         Выбрано: {selected.length} из 9{limitNote}
        </p>
       )}
       {selected.length > 1 && (
        <div className="new-dialog-name my-4 grid gap-2">
         <label htmlFor={`${id}-name`} className="text-sm font-medium">
          Название чата <span className="text-muted-foreground ml-1 font-normal">необязательно</span>
         </label>
         <Input
          id={`${id}-name`}
          maxLength={60}
          placeholder="Как назовём чат?"
          value={name}
          onChange={event => actions.setName(event.target.value)}
          disabled={locked}
         />
        </div>
       )}
       <div
        className="new-dialog-people mt-3 grid gap-1"
        role="group"
        aria-label="Друзья и участники общих групп"
        aria-describedby={group ? `${id}-limit` : undefined}
       >
        {visible.map(user =>
         group ? (
          <SelectionRow
           key={user.id}
           user={user}
           checked={selected.includes(user.id)}
           disabled={unavailable(user)}
           friend={isFriend(user.id)}
           onChange={() => actions.toggle(user.id)}
          />
         ) : (
          <button
           type="button"
           className="hover:bg-accent flex items-center gap-2 rounded-lg pr-3 text-left disabled:opacity-60"
           key={user.id}
           aria-label={'Написать ' + user.name}
           disabled={locked}
           onClick={() => actions.write(user.id)}
          >
           <div className="min-w-0 flex-1">
            <UserRow
             identity={user}
             menu={false}
             subtitle={user.bot ? 'Бот' : isFriend(user.id) ? 'Друг' : 'Общая группа'}
            />
           </div>
           {busy && selected.includes(user.id) ? (
            <LoaderCircle className="animate-spin" size={18} />
           ) : (
            <MessageCircle size={18} />
           )}
          </button>
         )
        )}
        {!visible.length && (
         <p className="new-dialog-empty text-muted-foreground m-0 px-2 py-6 text-center text-sm leading-normal">
          {emptyText}
         </p>
        )}
       </div>
      </div>
      <footer className="new-dialog-footer border-border shrink-0 border-t px-6 pt-4 pb-6">
       {error && (
        <p
         className="new-dialog-error text-destructive m-0 mb-3 text-sm leading-normal [overflow-wrap:anywhere]"
         role="alert"
        >
         {errorText}
        </p>
       )}
       <div className="new-dialog-actions flex justify-end gap-2">
        <RadixDialog.Close asChild>
         <Button variant="outline" type="button" disabled={busy}>
          Отмена
         </Button>
        </RadixDialog.Close>
        {(group || created) && (
         <Button type="submit" disabled={busy || (!created && selected.length < 2)}>
          {busy && <LoaderCircle className="new-dialog-spinner" size={16} aria-hidden="true" />}
          {group && selected.length < 2 ? 'Создать групповой чат' : submitLabel}
         </Button>
        )}
       </div>
      </footer>
     </form>
    </DialogSurface>
   </RadixDialog.Portal>
  </RadixDialog.Root>
 );
}
