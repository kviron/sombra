import {UserAvatar, type UserIdentity} from '@/shared/ui/user-avatar';

export type UserChoice = UserIdentity & {username?: string};

export function UserChoiceRow({
 user,
 selected,
 disabled,
 onSelect
}: {
 user: UserChoice;
 selected: boolean;
 disabled?: boolean;
 onSelect: () => void;
}) {
 return (
  <button
   type="button"
   className="hover:bg-accent flex w-full items-center gap-3 rounded-lg p-2 text-left disabled:opacity-50"
   aria-pressed={selected}
   disabled={disabled}
   onClick={onSelect}
  >
   <UserAvatar user={user} />
   <span className="min-w-0 flex-1 truncate">{user.name}</span>
   <span aria-hidden="true">{selected ? '✓' : '+'}</span>
  </button>
 );
}
