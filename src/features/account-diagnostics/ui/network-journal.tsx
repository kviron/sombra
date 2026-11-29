import {useEffect, useRef, useState} from 'react';
import {Search, Trash2} from 'lucide-react';
import {diagnosticsService} from '@/shared/api';
import type {NetworkEntry} from '@/shared/api/tauri';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {TooltipLabel} from '@/shared/ui/tooltip';

const timeFormat = new Intl.DateTimeFormat('ru-RU', {
 hour: '2-digit',
 minute: '2-digit',
 second: '2-digit',
 fractionalSecondDigits: 3
});

function statusLabel(entry: NetworkEntry) {
 if (entry.outcome === 'pending') return 'В процессе';
 if (entry.outcome === 'cancelled') return 'Отменён';
 if (entry.status === null) return 'Без ответа';
 return entry.outcome === 'failed' && entry.status < 400 ? `${entry.status} · ошибка` : String(entry.status);
}

export function NetworkJournal({available}: {available: boolean}) {
 const [entries, setEntries] = useState<NetworkEntry[] | null>(null);
 const [query, setQuery] = useState('');
 const [error, setError] = useState('');
 const [clearing, setClearing] = useState(false);
 const epoch = useRef(0);

 useEffect(() => {
  if (!available) return;
  let active = true;
  let timer: ReturnType<typeof setTimeout>;
  async function load() {
   const version = epoch.current;
   try {
    const next = await diagnosticsService.listNetwork();
    if (active && version === epoch.current) {
     setEntries(next);
     setError('');
    }
   } catch {
    if (active && version === epoch.current) setError('Не удалось прочитать список запросов.');
   }
   if (active) timer = setTimeout(load, 750);
  }
  void load();
  return () => {
   active = false;
   clearTimeout(timer);
  };
 }, [available]);

 async function clear() {
  setClearing(true);
  try {
   await diagnosticsService.clearNetwork();
   epoch.current++;
   setEntries([]);
  } catch {
   setError('Не удалось очистить список запросов.');
  } finally {
   setClearing(false);
  }
 }

 const terms = query.toLowerCase().trim().split(/\s+/);
 const visible = (entries ?? []).filter(entry => {
  const text = `POST /api ${entry.operation} ${statusLabel(entry)}`.toLowerCase();
  return terms.every(term => text.includes(term));
 });
 const empty = !available
  ? 'Запросы доступны в настольной Sombra.'
  : !entries
    ? 'Загрузка запросов…'
    : entries.length
      ? 'По этому фильтру запросов нет.'
      : 'Пока нет запросов.';

 return (
  <>
   <div className="border-border flex items-center gap-2 border-b px-3 py-2">
    <Search className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
    <Input
     type="search"
     aria-label="Фильтр запросов"
     placeholder="Фильтр по операции или статусу"
     value={query}
     disabled={!available}
     onChange={event => setQuery(event.currentTarget.value)}
    />
    <TooltipLabel content="Очистить список запросов">
     <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Очистить список запросов"
      disabled={clearing || !entries?.length}
      onClick={() => void clear()}
     >
      <Trash2 />
     </Button>
    </TooltipLabel>
   </div>
   <div className="journal-log-scroll bg-background" role="region" aria-label="Запросы клиента" tabIndex={0}>
    {visible.length ? (
     <table className="journal-network-table">
      <thead>
       <tr>
        <th scope="col">Время</th>
        <th scope="col">Операция</th>
        <th scope="col">Запрос</th>
        <th scope="col">Статус</th>
        <th scope="col">Длительность</th>
       </tr>
      </thead>
      <tbody>
       {visible.map(entry => (
        <tr key={entry.id} data-outcome={entry.outcome}>
         <td>{timeFormat.format(entry.time)}</td>
         <td>{entry.operation}</td>
         <td>POST /api</td>
         <td>{statusLabel(entry)}</td>
         <td>{entry.durationMs === null ? '—' : `${entry.durationMs} мс`}</td>
        </tr>
       ))}
      </tbody>
     </table>
    ) : (
     <p className="text-muted-foreground px-3 py-4">{error || empty}</p>
    )}
   </div>
   <div className="border-border text-muted-foreground flex flex-wrap justify-between gap-2 border-t px-3 py-2 text-xs">
    <span>{entries ? `${visible.length} из ${entries.length} запросов` : 'Запросы клиента'}</span>
    <span>{error && entries ? error : available ? 'Обновляется автоматически' : ''}</span>
   </div>
  </>
 );
}
