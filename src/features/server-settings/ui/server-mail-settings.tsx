import {useEffect, useState, type FormEvent} from 'react';
import {Button} from '@/shared/ui/button';
import {Checkbox} from '@/shared/ui/checkbox';
import {Input} from '@/shared/ui/input';
import {Label} from '@/shared/ui/label';
import type {ServerMailSettings as MailSettings} from '@/shared/types/server-mail';
import {serverMailService} from '../model/services/server-mail-service';

export function ServerMailSettings() {
 const [mail, setMail] = useState<MailSettings>();
 const [apiKey, setApiKey] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');

 useEffect(() => {
  let live = true;
  void serverMailService.settings().then(
   value => {
    if (live) setMail(value);
   },
   (reason: Error) => {
    if (live) setError(reason.message);
   }
  );
  return () => {
   live = false;
  };
 }, []);

 async function run(action: () => Promise<void>) {
  setBusy(true);
  setError('');
  setNotice('');
  try {
   await action();
  } catch (reason) {
   const message = (reason as Error).message;
   setError(message === 'ADMIN_MAIL_UNAVAILABLE' ? 'Почтовый сервис ещё не настроен.' : message);
  } finally {
   setBusy(false);
  }
 }

 function save(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!mail) return;
  const clear = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'clear';
  void run(async () => {
   const payload = {sender: mail.sender, enabled: !clear && mail.enabled};
   setMail(await serverMailService.save({...payload, ...(clear || apiKey ? {api_key: clear ? '' : apiKey} : {})}));
   setApiKey('');
   setNotice('Настройки почты сохранены.');
  });
 }

 function test(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const email = String(new FormData(event.currentTarget).get('email'));
  void run(async () => {
   await serverMailService.test(email);
   setNotice('Resend принял тестовое письмо.');
  });
 }

 return (
  <section className="space-y-4 rounded-lg border p-4" aria-labelledby="server-mail-title">
   <h3 id="server-mail-title" className="text-sm font-semibold">
    Почта · Resend
   </h3>
   {mail && (
    <>
     <form className="grid gap-3" onSubmit={save} autoComplete="off">
      <div className="grid gap-1.5">
       <Label htmlFor="server-mail-sender">Почта отправителя</Label>
       <Input
        id="server-mail-sender"
        type="email"
        maxLength={254}
        disabled={busy}
        value={mail.sender}
        onChange={event => setMail({...mail, sender: event.target.value})}
       />
      </div>
      <div className="grid gap-1.5">
       <Label htmlFor="server-mail-key">Ключ Resend</Label>
       <Input
        id="server-mail-key"
        type="password"
        autoComplete="new-password"
        maxLength={512}
        disabled={busy}
        value={apiKey}
        onChange={event => setApiKey(event.target.value)}
       />
       <p className="text-muted-foreground text-xs">
        {mail.configured ? 'Ключ сохранён на сервере.' : 'Ключ ещё не настроен.'}
       </p>
      </div>
      <div className="flex items-center gap-2">
       <Checkbox
        id="server-mail-enabled"
        checked={mail.enabled}
        disabled={busy || !mail.recoveryReady}
        onCheckedChange={enabled => setMail({...mail, enabled: enabled === true})}
       />
       <Label htmlFor="server-mail-enabled">Разрешить вход по коду и восстановление</Label>
      </div>
      {!mail.recoveryReady && (
       <p className="text-muted-foreground text-xs">Для восстановления нужен публичный HTTPS-адрес Sombra.</p>
      )}
      <div className="flex flex-wrap gap-2">
       <Button type="submit" disabled={busy}>
        Сохранить
       </Button>
       {mail.configured && (
        <Button type="submit" variant="outline" value="clear" formNoValidate disabled={busy}>
         Очистить ключ
        </Button>
       )}
      </div>
     </form>
     <form className="grid gap-2 border-t pt-3" onSubmit={test}>
      <Label htmlFor="server-mail-recipient">Получатель тестового письма</Label>
      <Input
       id="server-mail-recipient"
       name="email"
       type="email"
       maxLength={254}
       required
       disabled={busy || !mail.configured}
      />
      <Button type="submit" variant="outline" className="justify-self-start" disabled={busy || !mail.configured}>
       Отправить тест
      </Button>
     </form>
    </>
   )}
   {error && (
    <p className="text-destructive text-sm" role="alert">
     {error}
    </p>
   )}
   {notice && (
    <p className="text-muted-foreground text-sm" role="status">
     {notice}
    </p>
   )}
   {!mail && !error && (
    <p className="text-muted-foreground text-sm" role="status">
     Загрузка настроек…
    </p>
   )}
  </section>
 );
}
