import {useEffect, useRef, useState} from 'react';
import {Button} from '@/shared/ui/button';
import type {HermesQueueAction, HermesQueueSnapshot, HermesQueueTask} from '@/shared/types/server-settings';
import {serverSettingsService} from '../model/services/server-settings-service';

const statusText = {
 unconfigured: 'Управление очередью Hermes не настроено на сервере.',
 offline: 'Hermes не подключён.',
 online: 'Hermes подключён.'
};

const actions = {
 stop_all: {
  label: 'Остановить все задачи',
  confirm: 'Остановить выполняющиеся и отменить все ожидающие задачи Hermes в Sombra?',
  complete: 'Выполняющиеся задачи остановлены, ожидающие отменены.'
 },
 restart: {
  label: 'Перезапустить агента',
  confirm: 'Перезапустить общий шлюз Hermes? Подключение Telegram тоже будет временно прервано.',
  complete: 'Hermes перезапущен и снова подключён.'
 }
};

function QueueList({label, tasks}: {label: string; tasks: HermesQueueTask[]}) {
 return (
  <div className="grid gap-1">
   <h3 className="text-sm font-medium">
    {label} ({tasks.length})
   </h3>
   {tasks.length ? (
    <ul className="text-muted-foreground grid max-h-40 gap-1 overflow-y-auto text-sm">
     {tasks.map(task => (
      <li className="wrap-anywhere" key={task.id}>
       #{task.id} · {task.chat}
       {task.sender !== task.chat && ' · ' + task.sender} ·{' '}
       <time dateTime={new Date(task.createdAt * 1000).toISOString()}>
        {new Date(task.createdAt * 1000).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}
       </time>
      </li>
     ))}
    </ul>
   ) : (
    <p className="text-muted-foreground text-sm">Нет задач</p>
   )}
  </div>
 );
}

export function HermesAdmin() {
 const [queue, setQueue] = useState<HermesQueueSnapshot>();
 const [loadError, setLoadError] = useState(false);
 const [actionError, setActionError] = useState(false);
 const [submitting, setSubmitting] = useState(false);
 const requestVersion = useRef(0);

 useEffect(() => {
  let alive = true;
  let timer: ReturnType<typeof setTimeout>;
  async function load() {
   const version = requestVersion.current;
   try {
    const next = await serverSettingsService.hermesQueue();
    if (alive && version === requestVersion.current) {
     setQueue(next);
     setLoadError(false);
    }
   } catch {
    if (alive && version === requestVersion.current) setLoadError(true);
   } finally {
    if (alive) timer = setTimeout(() => void load(), 3000);
   }
  }
  void load();
  return () => {
   alive = false;
   clearTimeout(timer);
  };
 }, []);

 async function perform(action: HermesQueueAction) {
  if (!window.confirm(actions[action].confirm)) return;
  requestVersion.current++;
  setSubmitting(true);
  setActionError(false);
  try {
   const next = await serverSettingsService.hermesAction(action);
   requestVersion.current++;
   setQueue(next);
   setLoadError(false);
  } catch {
   setActionError(true);
  } finally {
   setSubmitting(false);
  }
 }

 const operation = queue?.operation;
 const pending = operation?.status === 'pending' || operation?.status === 'restarting';
 const disabled = submitting || pending || loadError || queue?.status !== 'online';
 return (
  <section className="grid gap-3 border-t pt-4" aria-label="Очередь Hermes">
   <h2 className="text-sm font-semibold">Очередь Hermes</h2>
   <p role="status" className="text-muted-foreground text-sm">
    {queue ? statusText[queue.status] : !loadError && 'Загрузка очереди Hermes…'}
   </p>
   {loadError && (
    <p role="alert" className="text-destructive text-sm">
     Не удалось обновить очередь Hermes.
    </p>
   )}
   {queue && queue.status !== 'unconfigured' && (
    <>
     <QueueList label="Выполняются" tasks={queue.running} />
     <QueueList label="Ожидают" tasks={queue.waiting} />
     <div className="flex flex-wrap gap-2">
      <Button
       type="button"
       size="sm"
       variant="destructive"
       disabled={disabled || !(queue.running.length || queue.waiting.length)}
       onClick={() => void perform('stop_all')}
      >
       {actions.stop_all.label}
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => void perform('restart')}>
       {actions.restart.label}
      </Button>
     </div>
    </>
   )}
   {actionError || operation?.status === 'failed' ? (
    <p role="alert" className="text-destructive text-sm">
     Hermes не подтвердил выполнение операции.
    </p>
   ) : (
    operation && (
     <p role="status" className="text-muted-foreground text-sm">
      {operation.status === 'complete'
       ? actions[operation.action].complete
       : operation.action === 'restart'
         ? 'Перезапуск Hermes…'
         : 'Остановка задач…'}
     </p>
    )
   )}
  </section>
 );
}
