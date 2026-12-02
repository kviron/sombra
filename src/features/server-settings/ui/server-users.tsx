import {useEffect, useId, useState, type FormEvent} from 'react';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {SettingsField} from '@/shared/ui/settings-field';
import {Textarea} from '@/shared/ui/textarea';
import type {AdminUserDetails, AdminUserPage, AdminUserPatch} from '@/shared/types/server-admin-users';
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

function UserCard({details, onChanged}: {details: AdminUserDetails; onChanged: () => void}) {
 const [{user, sessions}, setDetails] = useState(details);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const [confirm, setConfirm] = useState<Confirmation>();
 const fieldId = useId();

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
  <div className="grid min-w-0 gap-4 rounded-lg border p-4">
   <div className="flex flex-wrap items-start justify-between gap-2">
    <div className="min-w-0">
     <h4 className="font-medium wrap-anywhere">{user.name}</h4>
     <p className="text-muted-foreground text-xs">Регистрация {formatTime(user.created_at)}</p>
    </div>
    {user.superadmin && <Badge variant="outline">Суперадмин</Badge>}
    {user.blocked && <Badge variant="destructive">Заблокирован</Badge>}
   </div>
   <form key={JSON.stringify(fields.map(field => user[field]))} className="grid gap-3" onSubmit={save} noValidate>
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
      <Input
       id={fieldId + '-birthday'}
       name="birthday"
       type="date"
       defaultValue={user.birthday ?? ''}
       disabled={busy}
      />
     }
    />
    <div className="flex flex-wrap gap-2">
     <Button type="submit" size="sm" disabled={busy}>
      Сохранить профиль
     </Button>
     <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy || user.blocked}
      onClick={() => setConfirm({kind: 'reset'})}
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
        onClick={() => setConfirm({kind: 'block'})}
       >
        Заблокировать
       </Button>
      ))}
    </div>
   </form>
   <div className="grid gap-2 border-t pt-3">
    <h5 className="text-sm font-medium">Активные сеансы</h5>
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
        onClick={() => setConfirm({kind: 'session', id: session.id})}
       >
        Завершить сеанс
       </Button>
      </div>
     ))
    ) : (
     <p className="text-muted-foreground text-sm">Активных сеансов нет.</p>
    )}
   </div>
   {confirm && (
    <div className="bg-muted grid gap-2 rounded-md p-3" role="group" aria-label="Подтверждение">
     <p className="text-sm">
      {confirm.kind === 'block'
       ? 'Пользователь выйдет со всех устройств и не сможет войти до разблокировки.'
       : confirm.kind === 'session'
         ? 'Пользователь выйдет с выбранного устройства.'
         : `Отправить ссылку для сброса пароля на ${user.email}?`}
     </p>
     <div className="flex flex-wrap gap-2">
      <Button
       type="button"
       size="sm"
       variant={confirm.kind === 'reset' ? 'default' : 'destructive'}
       disabled={busy}
       onClick={performConfirmed}
      >
       Подтвердить
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(undefined)}>
       Отмена
      </Button>
     </div>
    </div>
   )}
   {error && (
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
 const [selection, setSelection] = useState<{id: string}>();
 const selected = selection?.id;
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
    <ul className="grid max-h-56 gap-1 overflow-y-auto" aria-label="Зарегистрированные пользователи">
     {page.users.map(user => (
      <li key={user.id}>
       <Button
        type="button"
        variant={selected === user.id ? 'secondary' : 'ghost'}
        className="h-auto min-h-8 w-full justify-start py-2 text-left whitespace-normal"
        aria-current={selected === user.id ? 'true' : undefined}
        onClick={() => {
         if (selected === user.id && !detailsError) return;
         setDetails(undefined);
         setDetailsError('');
         setSelection({id: user.id});
        }}
       >
        <span className="min-w-0 flex-1 wrap-anywhere">
         <span className="font-medium">{user.name}</span>
         <span className="text-muted-foreground ml-2 text-xs">{user.email}</span>
        </span>
        {user.blocked && <Badge variant="outline">Заблокирован</Badge>}
       </Button>
      </li>
     ))}
    </ul>
   ) : (
    <p className="text-muted-foreground text-sm">Пользователи не найдены.</p>
   )}
   {page && (page.previousOffset !== null || page.nextOffset !== null) && (
    <div className="flex gap-2">
     <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={page.previousOffset === null}
      onClick={() => changePage(page.previousOffset ?? offset)}
     >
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
     </Button>
    </div>
   )}
   {detailsError ? (
    <p role="alert" className="text-destructive text-sm">
     {detailsError}
    </p>
   ) : details ? (
    <UserCard key={details.user.id} details={details} onChanged={() => setRevision(value => value + 1)} />
   ) : (
    selected && (
     <p role="status" className="text-muted-foreground text-sm">
      Загрузка карточки…
     </p>
    )
   )}
  </section>
 );
}
