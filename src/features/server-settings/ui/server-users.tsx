import {useEffect, useId, useRef, useState, type FormEvent} from 'react';
import {ChevronLeft, ChevronRight, X} from 'lucide-react';
import {AlertDialog, Dialog} from 'radix-ui';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {AlertBackdrop, AlertSurface, DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {Input} from '@/shared/ui/input';
import {DatePicker} from '@/shared/ui/date-picker';
import {SettingsField} from '@/shared/ui/settings-field';
import {Textarea} from '@/shared/ui/textarea';
import type {AdminUser, AdminUserDetails, AdminUserPage, AdminUserPatch} from '@/shared/types/server-admin-users';
import {serverAdminUsersService as service} from '../model/services/server-admin-users-service';

const fields = ['name', 'email', 'bio', 'birthday'] as const;
const formatTime = (time: number) => new Date(time * 1000).toLocaleString();

function errorMessage(reason: unknown) {
 if (!(reason instanceof Error)) return 'Не удалось выполнить действие.';
 if (reason.message === 'ADMIN_MAIL_UNAVAILABLE') return 'Почтовый сервис для сброса паролей недоступен.';
 if (reason.message === 'ADMIN_FORBIDDEN') return 'У вас нет доступа к управлению пользователями.';
 return reason.message;
}

type Confirmation = {kind: 'block'} | {kind: 'session'; id: string} | {kind: 'reset'};

function UserCard({
 details,
 dirty,
 setDirty,
 busy,
 setBusy,
 onChanged
}: {
 details: AdminUserDetails;
 dirty: boolean;
 setDirty: (dirty: boolean) => void;
 busy: boolean;
 setBusy: (busy: boolean) => void;
 onChanged: () => void;
}) {
 const [{user, sessions}, setDetails] = useState(details);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const [confirm, setConfirm] = useState<Confirmation>();
 const fieldId = useId();
 const action =
  confirm?.kind === 'block' ? 'Заблокировать' : confirm?.kind === 'session' ? 'Завершить сеанс' : 'Отправить ссылку';

 async function run(action: () => Promise<void>) {
  setBusy(true);
  setError('');
  setNotice('');
  try {
   await action();
   setConfirm(undefined);
  } catch (reason) {
   setError(errorMessage(reason));
  } finally {
   setBusy(false);
  }
 }

 function save(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const patch: AdminUserPatch = {};
  for (const field of fields) {
   const value = String(data.get(field) ?? '');
   if (field === 'birthday') {
    if ((value || null) !== user.birthday) patch.birthday = value || null;
   } else if (value !== user[field]) {
    patch[field] = value;
   }
  }
  if (!Object.keys(patch).length) return;
  void run(async () => {
   const result = await service.update(user.id, patch);
   setDetails(current => ({...current, user: result.user}));
   setDirty(false);
   onChanged();
   setNotice('Профиль сохранён.');
  });
 }

 function setBlocked(blocked: boolean) {
  void run(async () => {
   const result = await service.setBlocked(user.id, blocked);
   setDetails(current => ({user: result.user, sessions: blocked ? [] : current.sessions}));
   onChanged();
   setNotice(blocked ? 'Пользователь заблокирован, сеансы завершены.' : 'Пользователь разблокирован.');
  });
 }

 function performConfirmed() {
  if (!confirm) return;
  if (confirm.kind === 'block') {
   setBlocked(true);
  } else if (confirm.kind === 'session') {
   void run(async () => {
    await service.revokeSession(user.id, confirm.id);
    setDetails(current => ({...current, sessions: current.sessions.filter(session => session.id !== confirm.id)}));
    setNotice('Сеанс завершён.');
   });
  } else {
   void run(async () => {
    const result = await service.requestPasswordReset(user.id);
    if (!result.ok) throw new Error('Не удалось отправить письмо для сброса пароля.');
    setNotice('Письмо для сброса пароля отправлено.');
   });
  }
 }

 return (
  <div className="grid min-w-0 gap-4">
   <div className="flex flex-wrap items-start justify-between gap-2">
    <div className="min-w-0">
     <h3 className="font-medium wrap-anywhere">{user.name}</h3>
     <p className="text-muted-foreground text-xs">Регистрация {formatTime(user.created_at)}</p>
    </div>
    {user.superadmin && <Badge variant="outline">Суперадмин</Badge>}
    {user.blocked && <Badge variant="destructive">Заблокирован</Badge>}
   </div>
   <form
    key={JSON.stringify(fields.map(field => user[field]))}
    className="grid gap-3"
    onChange={event => {
     const data = new FormData(event.currentTarget);
     setDirty(fields.some(key => data.get(key) !== (user[key] ?? '')));
     setNotice('');
    }}
    onSubmit={save}
    noValidate
   >
    <SettingsField
     label="Имя"
     htmlFor={fieldId + '-name'}
     control={
      <Input
       id={fieldId + '-name'}
       name="name"
       defaultValue={user.name}
       minLength={2}
       maxLength={64}
       required
       disabled={busy}
      />
     }
    />
    <SettingsField
     label="Электронная почта"
     htmlFor={fieldId + '-email'}
     control={
      <Input
       id={fieldId + '-email'}
       name="email"
       type="email"
       defaultValue={user.email}
       maxLength={254}
       required
       disabled={busy}
      />
     }
    />
    <SettingsField
     label="О себе"
     htmlFor={fieldId + '-bio'}
     control={
      <Textarea id={fieldId + '-bio'} name="bio" defaultValue={user.bio} rows={2} maxLength={380} disabled={busy} />
     }
    />
    <SettingsField
     label="Дата рождения"
     htmlFor={fieldId + '-birthday'}
     control={
      <DatePicker
       id={fieldId + '-birthday'}
       name="birthday"
       min="0001-01-01"
       max={new Date().toISOString().slice(0, 10)}
       defaultValue={user.birthday ?? ''}
       disabled={busy}
      />
     }
    />
    <div className="flex flex-wrap gap-2">
     <Button type="submit" size="sm" disabled={busy || !dirty}>
      Сохранить профиль
     </Button>
     <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy || user.blocked}
      onClick={() => {
       setError('');
       setConfirm({kind: 'reset'});
      }}
     >
      Сбросить пароль
     </Button>
     {!user.superadmin &&
      (user.blocked ? (
       <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setBlocked(false)}>
        Разблокировать
       </Button>
      ) : (
       <Button
        type="button"
        size="sm"
        variant="destructive"
        disabled={busy}
        onClick={() => {
         setError('');
         setConfirm({kind: 'block'});
        }}
       >
        Заблокировать
       </Button>
      ))}
    </div>
   </form>
   <div className="grid gap-2 border-t pt-3">
    <h3 className="text-sm font-medium">Активные сеансы</h3>
    {sessions.length ? (
     sessions.map(session => (
      <div key={session.id} className="flex flex-wrap items-center justify-between gap-2">
       <div className="min-w-0 text-sm wrap-anywhere">
        <p>{session.device || 'Устройство без названия'}</p>
        <p className="text-muted-foreground text-xs">Последняя активность {formatTime(session.last_seen)}</p>
       </div>
       <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => {
         setError('');
         setConfirm({kind: 'session', id: session.id});
        }}
       >
        Завершить сеанс
       </Button>
      </div>
     ))
    ) : (
     <p className="text-muted-foreground text-sm">Активных сеансов нет.</p>
    )}
   </div>
   <AlertDialog.Root
    open={!!confirm}
    onOpenChange={open => {
     if (!open && !busy) setConfirm(undefined);
    }}
   >
    <AlertDialog.Portal>
     <AlertBackdrop className="z-[112]" />
     <AlertSurface className="bg-popover text-popover-foreground fixed top-1/2 left-1/2 z-[113] grid max-h-[90dvh] w-[min(420px,90vw)] -translate-x-1/2 -translate-y-1/2 gap-3 overflow-auto rounded-xl border p-5 shadow-xl">
      <AlertDialog.Title className="font-semibold wrap-anywhere">
       {action} · {user.name}
      </AlertDialog.Title>
      <AlertDialog.Description className="text-muted-foreground text-sm wrap-anywhere">
       {confirm?.kind === 'block'
        ? 'Пользователь выйдет со всех устройств и не сможет войти до разблокировки.'
        : confirm?.kind === 'session'
          ? 'Пользователь выйдет с выбранного устройства.'
          : `Отправить ссылку для сброса пароля на ${user.email}?`}
      </AlertDialog.Description>
      {error && (
       <p role="alert" className="text-destructive text-sm">
        {error}
       </p>
      )}
      <div className="flex justify-end gap-2">
       <AlertDialog.Cancel asChild>
        <Button variant="outline" disabled={busy}>
         Отмена
        </Button>
       </AlertDialog.Cancel>
       <Button
        variant={confirm?.kind === 'reset' ? 'default' : 'destructive'}
        disabled={busy}
        onClick={performConfirmed}
       >
        {action}
       </Button>
      </div>
     </AlertSurface>
    </AlertDialog.Portal>
   </AlertDialog.Root>
   {error && !confirm && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
   {notice && (
    <p role="status" className="text-sm">
     {notice}
    </p>
   )}
  </div>
 );
}

export function ServerUsers() {
 const [query, setQuery] = useState('');
 const [offset, setOffset] = useState(0);
 const [revision, setRevision] = useState(0);
 const [page, setPage] = useState<AdminUserPage>();
 const [listError, setListError] = useState('');
 const [selection, setSelection] = useState<AdminUser>();
 const [busy, setBusy] = useState(false);
 const [dirty, setDirty] = useState(false);
 const opener = useRef<HTMLButtonElement | null>(null);
 const search = useRef<HTMLInputElement>(null);
 const [details, setDetails] = useState<AdminUserDetails>();
 const [detailsError, setDetailsError] = useState('');
 const fieldId = useId();

 useEffect(() => {
  let live = true;
  const timer = setTimeout(
   () => {
    void service
     .list(query, offset)
     .then(result => {
      if (live) {
       setPage(result);
       setListError('');
      }
     })
     .catch(reason => {
      if (live) setListError(errorMessage(reason));
     });
   },
   query ? 180 : 0
  );
  return () => {
   live = false;
   clearTimeout(timer);
  };
 }, [query, offset, revision]);

 useEffect(() => {
  if (!selection) return;
  let live = true;
  void service
   .details(selection.id)
   .then(result => {
    if (live) setDetails(result);
   })
   .catch(reason => {
    if (live) setDetailsError(errorMessage(reason));
   });
  return () => {
   live = false;
  };
 }, [selection]);

 function changePage(next: number) {
  setPage(undefined);
  setListError('');
  setOffset(next);
 }

 function openUser(user: AdminUser, trigger: HTMLButtonElement | null) {
  opener.current = trigger;
  setDetails(undefined);
  setDetailsError('');
  setDirty(false);
  setSelection(user);
 }

 return (
  <section className="grid gap-3" aria-labelledby={fieldId + '-title'}>
   <h3 id={fieldId + '-title'} className="text-base font-semibold">
    Пользователи
   </h3>
   <SettingsField
    label="Поиск пользователей"
    htmlFor={fieldId + '-search'}
    control={
     <Input
      ref={search}
      id={fieldId + '-search'}
      type="search"
      value={query}
      maxLength={254}
      placeholder="Имя или электронная почта"
      onChange={event => {
       changePage(0);
       setQuery(event.target.value);
      }}
     />
    }
   />
   {listError ? (
    <p role="alert" className="text-destructive text-sm">
     {listError}
    </p>
   ) : !page ? (
    <p role="status" className="text-muted-foreground text-sm">
     Загрузка пользователей…
    </p>
   ) : page.users.length ? (
    <div className="overflow-x-auto rounded-lg border">
     <table className="w-full text-left text-sm" aria-labelledby={fieldId + '-title'}>
      <thead className="bg-muted/50 text-muted-foreground">
       <tr>
        <th scope="col" className="px-3 py-2 font-medium">
         Имя
        </th>
        <th scope="col" className="px-3 py-2 font-medium">
         Почта
        </th>
        <th scope="col" className="px-3 py-2 font-medium">
         Статус
        </th>
       </tr>
      </thead>
      <tbody>
       {page.users.map(user => (
        <tr
         key={user.id}
         className="hover:bg-muted/50 focus-within:bg-muted/50 cursor-pointer border-t"
         onClick={event => openUser(user, event.currentTarget.querySelector('button'))}
        >
         <th scope="row" className="p-0 font-medium">
          <button
           type="button"
           aria-haspopup="dialog"
           className="focus-visible:outline-ring block w-full cursor-pointer px-3 py-2.5 text-left wrap-anywhere focus-visible:outline-2 focus-visible:-outline-offset-2"
          >
           {user.name}
          </button>
         </th>
         <td className="text-muted-foreground px-3 py-2.5 wrap-anywhere">{user.email}</td>
         <td className="px-3 py-2.5">
          {user.blocked ? (
           <Badge variant="destructive">Заблокирован</Badge>
          ) : user.superadmin ? (
           <Badge variant="outline">Суперадмин</Badge>
          ) : (
           <span className="text-muted-foreground">Активен</span>
          )}
         </td>
        </tr>
       ))}
      </tbody>
     </table>
    </div>
   ) : (
    <p className="text-muted-foreground text-sm">Пользователи не найдены.</p>
   )}
   {page && (page.previousOffset !== null || page.nextOffset !== null) && (
    <nav className="flex flex-wrap items-center justify-end gap-2" aria-label="Страницы пользователей">
     <span className="text-muted-foreground mr-auto text-xs">
      {offset + 1}–{offset + page.users.length}
     </span>
     <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={page.previousOffset === null}
      onClick={() => changePage(page.previousOffset ?? offset)}
     >
      <ChevronLeft />
      Назад
     </Button>
     <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={page.nextOffset === null}
      onClick={() => changePage(page.nextOffset ?? offset)}
     >
      Далее
      <ChevronRight />
     </Button>
    </nav>
   )}
   <Dialog.Root
    open={!!selection}
    onOpenChange={open => {
     if (!open && !busy && (!dirty || window.confirm('Отменить несохранённые изменения профиля?'))) {
      setSelection(undefined);
      setDirty(false);
     }
    }}
   >
    <Dialog.Portal>
     <DialogBackdrop className="z-[110]" />
     <DialogSurface
      data-server-user-dialog
      aria-describedby={undefined}
      className="text-foreground fixed top-1/2 left-1/2 z-[111] flex max-h-[calc(100dvh-32px)] w-[min(640px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border"
      onCloseAutoFocus={event => {
       event.preventDefault();
       (opener.current?.isConnected ? opener.current : search.current)?.focus();
      }}
     >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
       <Dialog.Title className="text-sm font-semibold">Настройки пользователя</Dialog.Title>
       <Dialog.Close asChild>
        <Button
         type="button"
         variant="ghost"
         size="icon-sm"
         aria-label="Закрыть настройки пользователя"
         disabled={busy}
        >
         <X />
        </Button>
       </Dialog.Close>
      </header>
      <div className="overflow-y-auto overscroll-contain p-4">
       {detailsError ? (
        <div className="grid justify-items-start gap-2">
         <p role="alert" className="text-destructive text-sm">
          {detailsError}
         </p>
         <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => selection && openUser({...selection}, opener.current)}
         >
          Повторить
         </Button>
        </div>
       ) : details ? (
        <UserCard
         key={details.user.id}
         details={details}
         dirty={dirty}
         setDirty={setDirty}
         busy={busy}
         setBusy={setBusy}
         onChanged={() => setRevision(value => value + 1)}
        />
       ) : (
        <p role="status" className="text-muted-foreground text-sm">
         Загрузка настроек · {selection?.name}
        </p>
       )}
      </div>
     </DialogSurface>
    </Dialog.Portal>
   </Dialog.Root>
  </section>
 );
}
