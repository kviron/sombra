import {Plus, RefreshCw} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {AuthSurface} from '@/shared/ui/auth-surface';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {desktopAccountActions, useDesktopAccounts} from '../model/desktop-accounts';

export function DesktopAccountPicker() {
 const {screen, accounts, busy, error} = useDesktopAccounts();
 return (
  <AuthSurface headingId="desktop-account-heading" className="max-w-[500px]">
   <strong className="text-primary text-sm">Sombra</strong>
   <h1 id="desktop-account-heading" className="mt-4 text-2xl leading-tight font-bold">
    Выберите аккаунт
   </h1>
   {screen === 'loading' && (
    <p role="status" className="text-muted-foreground mt-5 text-sm">
     Загрузка аккаунтов…
    </p>
   )}
   {error && (
    <p role="alert" className="text-destructive mt-4 text-sm">
     {error}
    </p>
   )}
   {screen === 'error' ? (
    <Button type="button" className="mt-5" variant="outline" onClick={() => void desktopAccountActions.load('startup')}>
     <RefreshCw /> Повторить
    </Button>
   ) : (
    screen === 'picker' && (
     <div className="mt-5 grid gap-2">
      {accounts.map(account => (
       <button
        key={account.id}
        type="button"
        disabled={busy}
        onClick={() => void desktopAccountActions.select(account)}
        className="border-border hover:bg-accent focus-visible:ring-ring flex min-h-16 w-full items-center gap-3 rounded-xl border p-3 text-left outline-none focus-visible:ring-2 disabled:opacity-60"
       >
        <UserAvatar user={account} size="md" presence={false} decorative />
        <span className="grid min-w-0 flex-1">
         <strong className="truncate text-sm">{account.name}</strong>
         {account.username && <span className="text-muted-foreground truncate text-xs">@{account.username}</span>}
        </span>
        {account.expired && <span className="text-muted-foreground text-xs">Войти снова</span>}
       </button>
      ))}
      <Button
       type="button"
       variant="outline"
       className="mt-2 justify-self-start"
       disabled={busy}
       onClick={() => desktopAccountActions.add()}
      >
       <Plus /> Добавить аккаунт
      </Button>
     </div>
    )
   )}
  </AuthSurface>
 );
}
