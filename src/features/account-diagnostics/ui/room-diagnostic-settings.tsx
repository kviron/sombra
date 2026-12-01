import {SettingsField} from '@/shared/ui/settings-field';
import {useId, useState} from 'react';
import {Activity} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Switch} from '@/shared/ui/switch';
import {OptionsSelect} from '@/shared/ui/select';
import type {Group} from '@/shared/types';
import {
 roomDiagnosticsService,
 type RoomDiagnosticBatch,
 type RoomDiagnosticAnalysis
} from '../model/services/room-diagnostics-service';

export function RoomDiagnosticSettings({
 group,
 refresh,
 roomId
}: {
 group: Group;
 refresh: () => Promise<unknown>;
 roomId?: string;
}) {
 const rooms = group.channels.filter(channel => channel.kind === 'voice');
 const fieldId = useId();
 const [selected, setSelected] = useState('');
 const room = roomId
  ? rooms.find(channel => channel.id === roomId)
  : (rooms.find(channel => channel.id === selected) ?? rooms[0]);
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
  <section
   className={roomId ? 'grid gap-3' : 'border-border mt-6 grid gap-2 border-t pt-5'}
   aria-label="Диагностика голосовых комнат"
  >
   {!roomId && (
    <>
     <h3 className="flex items-center gap-2 font-semibold">
      <Activity size={16} />
      Диагностика Сомбры
     </h3>
     <SettingsField
      label={<span className="font-medium">Голосовая комната</span>}
      control={
       <OptionsSelect
        label="Голосовая комната"
        value={room.id}
        disabled={busy}
        options={rooms.map(channel => ({value: channel.id, label: channel.name}))}
        onValueChange={id => {
         setSelected(id);
         setHistory(undefined);
         setError('');
        }}
       />
      }
     />
    </>
   )}
   <SettingsField
    className="border-b py-2"
    label="Диагностика включена"
    htmlFor={`${fieldId}-enabled`}
    control={
     <Switch
      id={`${fieldId}-enabled`}
      aria-label="Диагностика включена"
      checked={Boolean(room.diagnosticsRun)}
      disabled={busy}
      onCheckedChange={enabled => void save(enabled === true, room.diagnosticsAllowSombra === true)}
     />
    }
   />
   <SettingsField
    className="border-b py-2"
    label="Разрешить Сомбре разбирать замеры этой комнаты"
    htmlFor={`${fieldId}-sombra`}
    control={
     <Switch
      id={`${fieldId}-sombra`}
      aria-label="Разрешить Сомбре разбирать замеры этой комнаты"
      checked={room.diagnosticsAllowSombra === true}
      disabled={busy}
      onCheckedChange={allowed => void save(Boolean(room.diagnosticsRun), allowed === true)}
     />
    }
   />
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
