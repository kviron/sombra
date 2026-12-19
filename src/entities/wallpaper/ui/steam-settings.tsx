import {useEffect, useId, useRef, useState} from 'react';
import {tauri} from '@/shared/api';
import {Button} from '@/shared/ui/button';

const workshop = 'https://steamcommunity.com/app/431960/workshop/';
const confirmed = new Map<string, string>();

export function SteamWallpaperSettings({scope}: {scope?: string}) {
 const heading = useId();
 const current = useRef<string | null>(null);
 const [pending, setPending] = useState(false);
 const [steamId, setSteamId] = useState(() => (scope ? confirmed.get(scope) : undefined));
 const [error, setError] = useState('');
 const native = tauri.isTauri();
 function cancel() {
  const attempt = current.current;
  current.current = null;
  if (attempt) void tauri.commands.wallpapers.steamCancel(attempt).catch(() => {});
 }
 useEffect(() => cancel, []);
 async function connect() {
  if (!scope || current.current) return;
  const attempt = crypto.randomUUID();
  current.current = attempt;
  setPending(true);
  setError('');
  try {
   const id = await tauri.commands.wallpapers.steamSignIn(attempt);
   if (current.current !== attempt) return;
   confirmed.set(scope, id);
   setSteamId(id);
  } catch (cause) {
   if (current.current === attempt) setError(cause instanceof Error ? cause.message : String(cause));
  } finally {
   if (current.current === attempt) {
    current.current = null;
    setPending(false);
   }
  }
 }
 return (
  <section aria-labelledby={heading} className="border-glass-line bg-glass-content grid gap-2 rounded-xl border p-3.5">
   <div className="min-w-0">
    <h3 id={heading} className="text-sm font-semibold">
     Steam
    </h3>
    <p className="text-muted-foreground mt-0.5 text-xs">
     Для скачанных обоев вход не нужен. Подписка и скачивание выполняются в Steam.
    </p>
   </div>
   <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="outline" asChild>
     <a
      href={workshop}
      target="_blank"
      rel="noopener noreferrer"
      onClick={event => {
       if (!native) return;
       event.preventDefault();
       setError('');
       void tauri.openExternal(workshop).catch(() => setError('Не удалось открыть мастерскую Steam.'));
      }}
     >
      Мастерская Steam
     </a>
    </Button>
    {native &&
     scope &&
     (pending ? (
      <Button
       type="button"
       size="sm"
       variant="ghost"
       onClick={() => {
        cancel();
        setPending(false);
       }}
      >
       Отменить вход
      </Button>
     ) : steamId ? (
      <Button
       type="button"
       size="sm"
       variant="ghost"
       onClick={() => {
        confirmed.delete(scope);
        setSteamId(undefined);
       }}
      >
       Отвязать Steam
      </Button>
     ) : (
      <Button type="button" size="sm" variant="outline" onClick={() => void connect()}>
       Войти в Steam в браузере
      </Button>
     ))}
   </div>
   {error ? (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   ) : pending ? (
    <p role="status" className="text-muted-foreground text-xs">
     Заверши вход в браузере.
    </p>
   ) : steamId ? (
    <p role="status" className="text-muted-foreground text-xs">
     SteamID подтверждён: {steamId}. Связь действует до перезапуска Sombra.
    </p>
   ) : null}
  </section>
 );
}
