import {useState} from 'react';
import {Checkbox} from '@/shared/ui/checkbox';
import type {Group} from '@/shared/types';
import {sombraGroupService} from '../model/services/sombra-group-service';

export function SombraGroupSettings({
 group,
 installed,
 refresh
}: {
 group: Group;
 installed: boolean;
 refresh: () => Promise<unknown>;
}) {
 const [selected, setSelected] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const channel = group.channels.find(item => item.id === selected) ?? group.channels[0];

 async function save(enabled: boolean, channel?: string) {
  setBusy(true);
  setError('');
  try {
   if (channel) await sombraGroupService.channel(group.id, channel, enabled);
   else await sombraGroupService.access(group.id, enabled);
   await refresh();
  } catch {
   setError('Не удалось изменить настройки Сомбры.');
  } finally {
   setBusy(false);
  }
 }

 return (
  <section className="border-border mt-6 grid gap-3 border-t pt-5" aria-label="Сомбра в группе">
   <h3 className="font-semibold">Сомбра в группе</h3>
   <label className="flex items-center gap-2 text-sm">
    <Checkbox disabled={busy} checked={installed} onCheckedChange={value => void save(value === true)} />
    Разрешить Сомбре общаться в группе
   </label>
   {installed && channel && (
    <>
     <label className="grid gap-1 text-sm">
      Канал
      <select
       className="border-border bg-background rounded-md border p-2"
       disabled={busy}
       value={channel.id}
       onChange={event => setSelected(event.target.value)}
      >
       {group.channels.map(item => (
        <option key={item.id} value={item.id}>
         {item.name}
        </option>
       ))}
      </select>
     </label>
     <label className="flex items-center gap-2 text-sm">
      <Checkbox
       disabled={busy}
       checked={channel.sombraFreeResponses === true}
       onCheckedChange={value => void save(value === true, channel.id)}
      />
      Отвечать в этом канале без упоминания
     </label>
    </>
   )}
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
  </section>
 );
}
