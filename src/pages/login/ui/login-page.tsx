import {Input} from '@/shared/ui/input';
import {authService} from '@/entities/user';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {EyeIcon, EyeOffIcon} from 'lucide-react';
import {Checkbox} from '@/shared/ui/checkbox';
import {Button} from '@/shared/ui';
import {Label} from '@/shared/ui/label';

export function LoginPage({
 initialEmail = '',
 accountName,
 onBusyChange
}: {
 initialEmail?: string;
 accountName?: string;
 onBusyChange?: (busy: boolean) => void;
} = {}) {
 const [mailEnabled, setMailEnabled] = useState(false);
 const [mode, setMode] = useState<'password' | 'code' | 'reset'>('password');
 const [email, setEmail] = useState(initialEmail);
 const sentTo = useRef(new Map<string, number>());
 const [deadline, setDeadline] = useState(0);
 const [now, setNow] = useState(Date.now);
 const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
 useEffect(() => {
  if (!deadline) return;
  const tick = () => {
   setNow(Date.now());
   if (Date.now() >= deadline) setDeadline(0);
  };
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
 }, [deadline]);
 const [codeSent, setCodeSent] = useState(false);
 const [notice, setNotice] = useState('');
 const [visible, setVisible] = useState(false);
 const [error, setError] = useState('');
 const [busy, setBusy] = useState(false);
 useEffect(() => {
  let live = true;
  void authService
   .mailStatus()
   .then(({enabled}) => {
    if (live) setMailEnabled(enabled === true);
   })
   .catch(() => undefined);
  return () => {
   live = false;
  };
 }, []);

 function chooseMode(next: typeof mode) {
  setMode(next);
  setError('');
  setNotice('');
 }

 async function sendCode() {
  if (remaining) return;
  await authService.requestCode(email);
  const sent = Date.now();
  setNow(sent);
  sentTo.current.set(email.trim().toLowerCase(), sent + 60000);
  setDeadline(sent + 60000);
  setCodeSent(true);
  setNotice('Если эта почта привязана к аккаунту, на неё придёт код. Повторить отправку можно через минуту.');
 }

 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  setBusy(true);
  onBusyChange?.(true);
  setError('');
  setNotice('');
  try {
   const remember_me = data.get('remember_me') === 'on';
   if (mode === 'password') {
    await authService.login({email, password: data.get('password'), remember_me});
   } else if (mode === 'reset') {
    await authService.requestPasswordReset(email);
    setNotice('Если эта почта привязана к аккаунту, на неё придёт ссылка для сброса пароля.');
   } else if (!codeSent || (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'resend') {
    await sendCode();
   } else {
    await authService.loginWithCode({email, code: String(data.get('code')), remember_me});
   }
  } catch (error) {
   const message = (error as Error).message;
   setError(message === 'ADMIN_MAIL_UNAVAILABLE' ? 'Почтовый сервис сейчас недоступен.' : message);
  } finally {
   setBusy(false);
   onBusyChange?.(false);
  }
 }
 return (
  <main className="auth-form-page relative flex min-h-0 flex-1 overflow-y-auto px-6 py-10 [@media(max-height:650px)]:py-2 [@media(max-height:650px)]:[&_form]:mt-3 [@media(max-height:650px)]:[&_form]:gap-2 [@media(max-height:650px)]:[&_input]:h-9">
   <section aria-labelledby="login-title" className="m-auto w-full max-w-[440px]">
    <div className="border-border mb-6 border-b pb-4 [@media(max-height:650px)]:hidden">
     <strong className="text-primary">Sombra</strong>
    </div>
    <h1 id="login-title" className="text-[28px] leading-tight font-bold">
     {mode === 'code'
      ? 'Вход по коду'
      : mode === 'reset'
        ? 'Восстановление пароля'
        : accountName
          ? `Вход в аккаунт «${accountName}»`
          : 'Вход в аккаунт'}
    </h1>
    <form className="mt-6 grid gap-4" onSubmit={submit} onChange={() => setError('')}>
     <div className="grid gap-1.5">
      <Label htmlFor="email">Электронная почта</Label>
      <Input
       id="email"
       name="email"
       type="email"
       readOnly={busy || Boolean(accountName && initialEmail)}
       value={email}
       onChange={event => {
        setEmail(event.target.value);
        const until = sentTo.current.get(event.target.value.trim().toLowerCase());
        setNow(Date.now());
        setDeadline(until ?? 0);
        setCodeSent(!!until);
        setNotice('');
       }}
       autoComplete="username"
       placeholder="you@example.com"
       required
       maxLength={254}
       className="h-11"
      />
     </div>
     {mode === 'password' && (
      <div className="grid gap-1.5">
       <Label htmlFor="password">Пароль</Label>
       <div className="relative">
        <Input
         id="password"
         name="password"
         type={visible ? 'text' : 'password'}
         autoComplete="current-password"
         placeholder="Введите пароль"
         required
         className="h-11 pr-12"
        />
        <Button
         type="button"
         variant="ghost"
         size="icon"
         onClick={() => setVisible(!visible)}
         aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
         aria-pressed={visible}
         className="absolute top-1/2 right-1 -translate-y-1/2"
        >
         {visible ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
       </div>
      </div>
     )}
     {mode === 'code' && codeSent && (
      <div className="grid gap-1.5">
       <Label htmlFor="login-code">Код из письма</Label>
       <Input
        autoFocus
        id="login-code"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        className="h-11"
       />
      </div>
     )}
     {(mode === 'password' || (mode === 'code' && codeSent)) && (
      <div className="space-y-1">
       <div className="flex min-h-7 items-center gap-2.5 text-sm">
        <Checkbox id="remember-me" name="remember_me" value="on" aria-describedby="remember-hint" />
        <Label htmlFor="remember-me" className="cursor-pointer font-normal">
         Оставаться в системе
        </Label>
       </div>
       <p id="remember-hint" className="text-muted-foreground pl-[26px] text-xs">
        Сохранять вход на этом устройстве в течение года.
       </p>
      </div>
     )}
     {error && (
      <p role="alert" className="text-destructive text-sm leading-5">
       {error}
      </p>
     )}
     {notice && (
      <p role="status" className="text-muted-foreground text-sm">
       {notice}
      </p>
     )}
     <Button disabled={busy} type="submit" className="h-11 w-full text-sm">
      {mode === 'reset' ? 'Отправить ссылку' : mode === 'code' && !codeSent ? 'Отправить код' : 'Войти'}
     </Button>
     {mode === 'code' && codeSent && (
      <Button type="submit" variant="ghost" disabled={busy || remaining > 0} formNoValidate value="resend">
       {remaining ? 'Повторная отправка через ' + remaining + ' с' : 'Отправить код ещё раз'}
      </Button>
     )}
    </form>
    {mailEnabled && (
     <div className="mt-4 flex flex-wrap gap-2">
      {mode === 'password' ? (
       <>
        <Button type="button" variant="link" disabled={busy} onClick={() => chooseMode('code')}>
         Войти по коду
        </Button>
        <Button type="button" variant="link" disabled={busy} onClick={() => chooseMode('reset')}>
         Забыли пароль?
        </Button>
       </>
      ) : (
       <Button type="button" variant="link" disabled={busy} onClick={() => chooseMode('password')}>
        Вернуться ко входу с паролем
       </Button>
      )}
     </div>
    )}
    {mode === 'password' && !accountName && (
     <p className="text-muted-foreground mt-4 text-sm">
      Нет аккаунта?{' '}
      <a
       href="#register"
       className="text-foreground focus-visible:outline-ring font-medium underline-offset-4 hover:underline focus-visible:outline-2"
      >
       Создать аккаунт
      </a>
     </p>
    )}
   </section>
  </main>
 );
}
