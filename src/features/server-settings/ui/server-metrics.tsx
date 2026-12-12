import {useEffect, useId, useState} from 'react';
import type {ServerMetricsSnapshot} from '@/shared/types/server-settings';
import {Progress} from '@/shared/ui/progress';
import {serverSettingsService} from '../model/services/server-settings-service';

const checkInterval = 15_000;
const percentFormat = new Intl.NumberFormat('ru', {style: 'percent', maximumFractionDigits: 1});
const sizeFormat = new Intl.NumberFormat('ru', {style: 'unit', unit: 'gigabyte', maximumFractionDigits: 1});

function CheckedTime({value}: {value: number}) {
 const date = new Date(value * 1000);
 return <time dateTime={date.toISOString()}>{date.toLocaleString('ru')}</time>;
}

function Resource({
 title,
 percent,
 description,
 stale
}: {
 title: string;
 percent?: number;
 description?: string;
 stale: boolean;
}) {
 return (
  <div className="grid content-start gap-2 rounded-lg border p-3">
   <dt className="font-medium">{title}</dt>
   <dd className="grid gap-1">
    {percent === undefined ? (
     <span className="text-muted-foreground">Нет данных</span>
    ) : (
     <>
      <span className="text-xl font-semibold tabular-nums">{percentFormat.format(percent / 100)}</span>
      {description && <span className="text-muted-foreground text-xs">{description}</span>}
      <Progress aria-label={title} value={percent} />
      {stale && <span className="text-xs text-amber-700 dark:text-amber-300">Данные устарели</span>}
     </>
    )}
   </dd>
  </div>
 );
}

export function ServerMetrics() {
 const label = useId();
 const [view, setView] = useState<{
  snapshot?: ServerMetricsSnapshot;
  failedAt?: number;
  offline?: boolean;
  accessDenied?: boolean;
 }>({});

 useEffect(() => {
  let alive = true;
  let timer: ReturnType<typeof setTimeout>;
  async function check() {
   try {
    const snapshot = await serverSettingsService.metrics();
    if (alive) setView(current => ({snapshot, failedAt: current.failedAt}));
   } catch (reason) {
    if (!alive) return;
    const message = reason instanceof Error ? reason.message : String(reason);
    if (message.includes('ADMIN_FORBIDDEN') || message.includes('AUTH_REQUIRED')) {
     setView({accessDenied: true});
     return;
    }
    setView(current => ({snapshot: current.snapshot, failedAt: Math.floor(Date.now() / 1000), offline: true}));
   }
   if (alive) timer = setTimeout(() => void check(), checkInterval);
  }
  void check();
  return () => {
   alive = false;
   clearTimeout(timer);
  };
 }, []);

 const {snapshot, failedAt, offline, accessDenied} = view;
 const isStale = (checkedAt?: number) =>
  Boolean(
   offline || (snapshot && checkedAt !== undefined && snapshot.checkedAt - checkedAt >= snapshot.staleAfterSeconds)
  );
 const apiFailureAt = Math.max(failedAt ?? 0, snapshot?.api.lastFailureAt ?? 0);

 return (
  <section className="grid gap-3 border-b pb-4 text-sm" aria-labelledby={label}>
   <div className="grid gap-1">
    <h3 id={label} className="font-semibold">
     Состояние сервера
    </h3>
    {snapshot && (
     <p className="text-muted-foreground text-xs">
      Последняя успешная проверка · <CheckedTime value={snapshot.checkedAt} />
     </p>
    )}
   </div>
   {accessDenied ? (
    <p role="status" className="text-muted-foreground">
     Нет доступа к состоянию сервера
    </p>
   ) : !snapshot && !offline ? (
    <p role="status" className="text-muted-foreground">
     Загрузка состояния сервера…
    </p>
   ) : (
    <>
     <dl className="grid gap-4 sm:grid-cols-3">
      <Resource title="CPU" percent={snapshot?.cpu?.value} stale={isStale(snapshot?.cpu?.checkedAt)} />
      {(['memory', 'disk'] as const).map(key => {
       const sample = snapshot?.[key];
       const usage = sample?.value;
       return (
        <Resource
         key={key}
         title={key === 'memory' ? 'Память' : 'Диск данных'}
         percent={usage ? (100 * usage.usedBytes) / usage.totalBytes : undefined}
         description={
          usage && `${sizeFormat.format(usage.usedBytes / 1e9)} из ${sizeFormat.format(usage.totalBytes / 1e9)}`
         }
         stale={isStale(sample?.checkedAt)}
        />
       );
      })}
     </dl>
     <dl className="grid gap-4 sm:grid-cols-2">
      <div className="grid content-start gap-1">
       <dt className="font-medium">API</dt>
       <dd className={offline ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'} aria-live="polite">
        ● {offline ? 'Недоступен' : 'Доступен'}
       </dd>
       {apiFailureAt > 0 && (
        <dd className="text-muted-foreground text-xs">
         Последний сбой · <CheckedTime value={apiFailureAt} />
         {snapshot?.api.lastFailureAt === apiFailureAt &&
          snapshot.api.lastFailureStatus &&
          ` · HTTP ${snapshot.api.lastFailureStatus}`}
        </dd>
       )}
      </div>
      <div className="grid content-start gap-1">
       <dt className="font-medium">Hermes</dt>
       <dd
        aria-live="polite"
        className={
         offline || snapshot?.hermes.status === 'missing'
          ? 'text-muted-foreground'
          : snapshot?.hermes.status === 'available'
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-destructive'
        }
       >
        ●{' '}
        {snapshot?.hermes.status === 'available'
         ? 'На связи'
         : snapshot?.hermes.status === 'unavailable'
           ? 'Связь потеряна'
           : 'Нет данных'}
        {offline && snapshot?.hermes.lastSeenAt && ' · данные устарели'}
       </dd>
       {snapshot?.hermes.lastSeenAt && (
        <dd className="text-muted-foreground text-xs">
         Последний сигнал · <CheckedTime value={snapshot.hermes.lastSeenAt} />
        </dd>
       )}
       {snapshot?.hermes.lastFailureAt && (
        <dd className="text-muted-foreground text-xs">
         Последний сбой · <CheckedTime value={snapshot.hermes.lastFailureAt} />
        </dd>
       )}
      </div>
     </dl>
    </>
   )}
  </section>
 );
}
