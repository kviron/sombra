import {Button} from '@/shared/ui/button';
import type {RemotePhase} from '../model/remote-session';
import {Monitor, ShieldAlert, MousePointer2} from 'lucide-react';

type Props = {
 phase: RemotePhase;
 name: string;
 error?: string;
 viewOnly: boolean;
 onAllow: () => void;
 onRequest: () => void;
 onStop: () => void;
};

export function RemoteControlBar({phase, name, error, viewOnly, onAllow, onRequest, onStop}: Props) {
 const active = phase === 'hosting' || phase === 'control';
 const Icon = active ? ShieldAlert : phase === 'request' ? MousePointer2 : Monitor;
 return (
  <div
   className="bg-card flex w-full min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border p-3 text-sm"
   data-remote-phase={phase}
  >
   <div role="status" className="flex min-w-0 flex-1 basis-44 items-start gap-2">
    <Icon
     aria-hidden="true"
     size={18}
     className={active ? 'text-destructive mt-0.5 shrink-0' : 'text-muted-foreground mt-0.5 shrink-0'}
    />
    <div className="min-w-0 [overflow-wrap:anywhere] break-words">
     <strong className="block font-medium">Sombra Remote</strong>
     {viewOnly && (
      <p className="text-muted-foreground">Только просмотр: для управления нужен выбранный экран Windows.</p>
     )}
     {error && <p role="alert">{error}</p>}
     {phase === 'available' && <p>Можно запросить управление.</p>}
     {phase === 'request' && (
      <p>
       <strong>{name}</strong> запрашивает управление выбранным экраном на 10 минут.
      </p>
     )}
     {phase === 'hosting' && (
      <>
       <p>
        <strong>{name}</strong> управляет выбранным экраном.
       </p>
       <p className="text-muted-foreground text-xs">Escape / F8 — быстрый отзыв</p>
      </>
     )}
     {phase === 'waiting' && <p>Ждём разрешения.</p>}
     {phase === 'control' && <p>Управление включено. Наведите курсор на экран.</p>}
    </div>
   </div>
   <div className="flex min-w-0 flex-wrap items-center gap-2">
    {phase === 'available' && (
     <Button
      size="sm"
      onClick={event => {
       if (event.nativeEvent.isTrusted) onRequest();
      }}
     >
      Запросить управление
     </Button>
    )}
    {phase === 'request' && (
     <>
      <Button
       size="sm"
       onClick={event => {
        if (event.nativeEvent.isTrusted) onAllow();
       }}
      >
       Разрешить
      </Button>
      <Button variant="outline" size="sm" onClick={onStop}>
       Отклонить
      </Button>
     </>
    )}
    {phase === 'waiting' && (
     <Button variant="outline" size="sm" onClick={onStop}>
      Отменить
     </Button>
    )}
    {active && (
     <Button variant="destructive" size="sm" onClick={onStop}>
      Прекратить управление
     </Button>
    )}
   </div>
  </div>
 );
}
