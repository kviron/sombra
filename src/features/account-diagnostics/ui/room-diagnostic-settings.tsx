import {useState} from 'react';
import {Activity} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Checkbox} from '@/shared/ui/checkbox';
import type {Group} from '@/shared/types';
import {
 roomDiagnosticsService,
 type RoomDiagnosticBatch,
 type RoomDiagnosticAnalysis
} from '../model/services/room-diagnostics-service';

export function RoomDiagnosticSettings({group, refresh}: {group: Group; refresh: () => Promise<unknown>}) {
 const rooms = group.channels.filter(channel => channel.kind === 'voice');
 const [selected, setSelected] = useState('');
 const room = rooms.find(channel => channel.id === selected) ?? rooms[0];
 const [history, setHistory] = useState<{
  room: string;
  batches: RoomDiagnosticBatch[];
  next: string | null;
  analysis: RoomDiagnosticAnalysis[];
 }>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const visible = history?.room === room?.id ? history : undefined;

 async function save(enabled: boolean, allowSombra: boolean) {
  if (!room) return;
  setBusy(true);
  setError('');
  try {
   await roomDiagnosticsService.config({group: group.id, room: room.id, enabled, allowSombra});
   await refresh();
  } catch {
   setError('Не удалось сохранить настройки диагностики.');
  } finally {
   setBusy(false);
  }
 }

 async function load(before?: string) {
  if (!room) return;
  setBusy(true);
  setError('');
  try {
   const result = await roomDiagnosticsService.history({group: group.id, room: room.id, before});
   setHistory({
    room: room.id,
    ...result,
    batches: before ? [...(visible?.batches ?? []), ...result.batches] : result.batches
   });
  } catch {
   setHistory(undefined);
   setError('Не удалось открыть историю диагностики.');
  } finally {
   setBusy(false);
  }
 }

 async function analyze(batch: string) {
  if (!room) return;
  setBusy(true);
  setError('');
  try {
   const {result} = await roomDiagnosticsService.analyze({group: group.id, room: room.id, batch});
   setHistory(current =>
    current?.room === room.id
     ? {...current, analysis: [...current.analysis.filter(item => item.batch !== batch), {batch, result}]}
     : current
   );
  } catch {
   setError('Сомбра не смогла принять замер на разбор.');
  } finally {
   setBusy(false);
  }
 }

 if (!room) return null;
 return (
  <section className="border-border mt-6 grid gap-3 border-t pt-5" aria-label="Диагностика голосовых комнат">
   <h3 className="flex items-center gap-2 font-semibold">
    <Activity size={16} />
    Диагностика Сомбры
   </h3>
   <label className="grid gap-1 text-sm">
    Голосовая комната
    <select
     className="border-border bg-background rounded-md border p-2"
     disabled={busy}
     value={room.id}
     onChange={event => {
      setSelected(event.target.value);
      setHistory(undefined);
      setError('');
     }}
    >
     {rooms.map(channel => (
      <option key={channel.id} value={channel.id}>
       {channel.name}
      </option>
     ))}
    </select>
   </label>
   <label className="flex items-center gap-2 text-sm">
    <Checkbox
     checked={Boolean(room.diagnosticsRun)}
     disabled={busy}
     onCheckedChange={enabled => void save(enabled === true, room.diagnosticsAllowSombra === true)}
    />
    Диагностика включена
   </label>
   <label className="flex items-center gap-2 text-sm">
    <Checkbox
     checked={room.diagnosticsAllowSombra === true}
     disabled={busy}
     onCheckedChange={allowed => void save(Boolean(room.diagnosticsRun), allowed === true)}
    />
    Разрешить Сомбре разбирать замеры этой комнаты
   </label>
   <p className="text-muted-foreground text-sm">
    Технические замеры хранятся семь дней. История доступна администраторам с правом диагностики.
   </p>
   <Button
    type="button"
    size="sm"
    variant="outline"
    className="justify-self-start"
    disabled={busy}
    onClick={() => void load()}
   >
    {visible ? 'Обновить историю' : 'Открыть историю'}
   </Button>
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
   {visible &&
    (visible.batches.length ? (
     <ul className="grid gap-2">
      {visible.batches.map(batch => (
       <li key={batch.id} className="border-border rounded-md border p-2 text-sm">
        <details>
         <summary className="cursor-pointer">
          {batch.name || 'Участник'} · {new Date(batch.receivedAt * 1000).toLocaleString('ru-RU')}
         </summary>
         <p className="text-muted-foreground my-2">
          {batch.report.samples.length} отсчётов · {batch.report.events.length} событий
         </p>
         <pre className="bg-muted max-h-48 overflow-auto rounded p-2 text-xs">
          {JSON.stringify(batch.report, null, 2)}
         </pre>
        </details>
        {room.diagnosticsAllowSombra && (
         <div className="mt-2 space-y-1">
          {visible.analysis.find(item => item.batch === batch.id) ? (
           <p className="whitespace-pre-wrap" role="status">
            {visible.analysis.find(item => item.batch === batch.id)?.result ??
             'Сомбра разбирает этот замер. Обновите историю, чтобы увидеть ответ.'}
           </p>
          ) : (
           <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void analyze(batch.id)}>
            Попросить Сомбру разобрать замер
           </Button>
          )}
         </div>
        )}
       </li>
      ))}
     </ul>
    ) : (
     <p role="status" className="text-muted-foreground text-sm">
      Замеров пока нет.
     </p>
    ))}
   {visible?.next && (
    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void load(visible.next!)}>
     Более ранние замеры
    </Button>
   )}
  </section>
 );
}
