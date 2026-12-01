import {SettingsField} from '@/shared/ui/settings-field';
import {useId, useState} from 'react';
import {Switch} from '@/shared/ui/switch';
import {OptionsSelect} from '@/shared/ui/select';
import type {Group} from '@/shared/types';
import {sombraGroupService} from '../model/services/sombra-group-service';

export function SombraGroupSettings({
 group,
 installed,
 allowAllChannels,
 refresh
}: {
 group: Group;
 installed: boolean;
 allowAllChannels?: boolean;
 refresh: () => Promise<unknown>;
}) {
 const fieldId = useId();
 const [selected, setSelected] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const channel = group.channels.find(item => item.id === selected) ?? group.channels[0];

 const allChannels = allowAllChannels && group.sombraFreeResponses === true;

 async function save(change: () => Promise<unknown>) {
  setBusy(true);
  setError('');
  try {
   await change();
   await refresh();
  } catch {
   setError('Не удалось изменить настройки Сомбры.');
  } finally {
   setBusy(false);
  }
 }

 return (
  <section className="border-border mt-6 grid gap-2 border-t pt-5" aria-label="Сомбра в группе">
   <h3 className="font-semibold">Сомбра в группе</h3>
   <SettingsField
    className="border-b py-2"
    label="Разрешить Сомбре общаться в группе"
    htmlFor={`${fieldId}-access`}
    control={
     <Switch
      id={`${fieldId}-access`}
      aria-label="Разрешить Сомбре общаться в группе"
      disabled={busy}
      checked={installed}
      onCheckedChange={value => void save(() => sombraGroupService.access(group.id, value === true))}
     />
    }
   />
   {installed && allowAllChannels && (
    <SettingsField
     className="border-b py-2"
     label="Отвечать без упоминания во всех каналах"
     htmlFor={`${fieldId}-all`}
     control={
      <Switch
       id={`${fieldId}-all`}
       aria-label="Отвечать без упоминания во всех каналах"
       disabled={busy}
       checked={allChannels}
       onCheckedChange={value => void save(() => sombraGroupService.allChannels(group.id, value === true))}
      />
     }
    />
   )}
   {installed && !allChannels && channel && (
    <>
     <SettingsField
      label={<span className="font-medium">Канал</span>}
      control={
       <OptionsSelect
        label="Канал"
        value={channel.id}
        disabled={busy}
        options={group.channels.map(item => ({value: item.id, label: item.name}))}
        onValueChange={setSelected}
       />
      }
     />
     <SettingsField
      className="border-b py-2"
      label="Отвечать в этом канале без упоминания"
      htmlFor={`${fieldId}-channel`}
      control={
       <Switch
        id={`${fieldId}-channel`}
        aria-label="Отвечать в этом канале без упоминания"
        disabled={busy}
        checked={channel.sombraFreeResponses === true}
        onCheckedChange={value => void save(() => sombraGroupService.channel(group.id, channel.id, value === true))}
       />
      }
     />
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
