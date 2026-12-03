import {Plus, RefreshCw} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {desktopAccountActions, useDesktopAccounts} from '../model/desktop-accounts';

export function DesktopAccountPicker() {
 const {screen, accounts, busy, error} = useDesktopAccounts();
 return (
  <main className="flex min-h-0 flex-1 items-start overflow-y-auto px-6 py-10 sm:items-center">
   <section
    aria-labelledby="desktop-account-heading"
    className="border-border bg-background/90 m-auto w-full max-w-[500px] rounded-2xl border p-6 shadow-lg backdrop-blur-md sm:p-8"
   >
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
     <Button
      type="button"
      className="mt-5"
      variant="outline"
      onClick={() => void desktopAccountActions.load('startup')}
     >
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
   </section>
  </main>
 );
}
