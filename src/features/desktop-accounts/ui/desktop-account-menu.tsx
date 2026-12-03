import {ArrowLeftRight, Check, Plus} from 'lucide-react';
import {isTauri} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {
 DropdownMenu,
 DropdownMenuContent,
 DropdownMenuItem,
 DropdownMenuSeparator,
 DropdownMenuTrigger
} from '@/shared/ui/dropdown-menu';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {desktopAccountActions, useDesktopAccounts} from '../model/desktop-accounts';

export function DesktopAccountMenu() {
 const {accounts, activeId, busy, error} = useDesktopAccounts();
 if (!isTauri() || !activeId) return null;
 return (
  <DropdownMenu>
   <DropdownMenuTrigger asChild>
    <Button
     type="button"
     variant="ghost"
     size="icon-sm"
     disabled={busy}
     aria-label="Переключить аккаунт"
     title="Переключить аккаунт"
    >
     <ArrowLeftRight />
    </Button>
   </DropdownMenuTrigger>
   <DropdownMenuContent align="end" className="w-60">
    {accounts.map(account => (
     <DropdownMenuItem
      key={account.id}
      disabled={account.id === activeId}
      onSelect={() => void desktopAccountActions.select(account)}
     >
      <UserAvatar user={account} size="sm" presence={false} decorative />
      <span className="grid min-w-0 flex-1">
       <strong className="truncate font-medium">{account.name}</strong>
       {account.username && <span className="text-muted-foreground truncate text-xs">@{account.username}</span>}
      </span>
      {account.id === activeId && <Check aria-label="Текущий аккаунт" />}
     </DropdownMenuItem>
    ))}
    <DropdownMenuSeparator />
    <DropdownMenuItem onSelect={() => desktopAccountActions.add()}>
     <Plus /> Добавить аккаунт
    </DropdownMenuItem>
    {error && (
     <p role="alert" className="text-destructive px-2 py-1 text-xs">
      {error}
     </p>
    )}
   </DropdownMenuContent>
  </DropdownMenu>
 );
}
