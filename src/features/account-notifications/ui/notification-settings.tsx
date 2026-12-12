import {useState} from 'react';
import {Input} from '@/shared/ui/input';
import {Button} from '@/shared/ui/button';
import {LoaderCircle} from 'lucide-react';
import {type ChatPreferences} from '@/shared/types';
import {useNotificationSettings} from '../model/use-notification-settings';
import {Switch} from '@/shared/ui/switch';
import {SettingsField} from '@/shared/ui/settings-field';
import './notification-settings.css';
import '@/shared/ui/account-media-settings.css';

export function NotificationSettings({
 preferences,
 dialogs,
 ready,
 onSaved
}: {
 preferences?: ChatPreferences;
 dialogs: {id: string; name: string}[];
 ready: boolean;
 onSaved: (preferences: ChatPreferences) => void;
}) {
 const model = useNotificationSettings({preferences, ready, onSaved});
 const [query, setQuery] = useState('');
 const [all, setAll] = useState(false);
 const muted = (id: string) => !!preferences?.dialogs?.[id]?.muted;
 const visible = dialogs.filter(dialog =>
  all ? dialog.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')) : muted(dialog.id)
 );
 return (
  <section
   className="notification-settings account-media-notifications"
   aria-label="Настройки уведомлений"
   aria-busy={model.busy}
  >
   <SettingsField
    className="border-b py-3"
    label="Личные сообщения"
    htmlFor="notify-direct"
    description="Личные и групповые диалоги из списка переписок."
    control={
     <Switch
      id="notify-direct"
      aria-label="Уведомления из личных сообщений"
      checked={model.checked('direct')}
      disabled={model.disabled}
      onCheckedChange={value => void model.change('direct', value)}
     />
    }
   />
   <SettingsField
    className="border-b py-3"
    label="Сообщения в группах"
    htmlFor="notify-groups"
    description="Все текстовые каналы и чаты голосовых каналов ваших групп."
    control={
     <Switch
      id="notify-groups"
      aria-label="Уведомления из групп"
      checked={model.checked('groups')}
      disabled={model.disabled}
      onCheckedChange={value => void model.change('groups', value)}
     />
    }
   />
   <div className="notification-help mt-7">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <h2>Отдельные чаты</h2>
     {!!dialogs.length && (
      <Button
       variant="outline"
       type="button"
       size="sm"
       onClick={() => {
        setQuery('');
        setAll(!all);
       }}
      >
       {all ? 'Только отключённые' : 'Все чаты'}
      </Button>
     )}
    </div>
    <p>
     {model.checked('direct')
      ? 'Отключите уведомления для отдельных переписок.'
      : 'Личные уведомления выключены. Настройки чатов применятся после их включения.'}
    </p>
    {all && (
     <Input
      aria-label="Найти чат"
      placeholder="Поиск по названию"
      value={query}
      onChange={event => setQuery(event.target.value)}
     />
    )}
    <div className="max-h-64 overflow-auto">
     {visible.map(dialog => (
      <div key={dialog.id} className="flex items-center justify-between gap-4 border-b py-3">
       <span className="min-w-0 truncate text-sm font-medium">{dialog.name}</span>
       <Switch
        aria-label={'Уведомления · ' + dialog.name}
        checked={!muted(dialog.id)}
        disabled={model.disabled}
        onCheckedChange={enabled => model.change({dialog: dialog.id}, enabled)}
       />
      </div>
     ))}
     {!visible.length && (
      <p className="text-muted-foreground">{all ? 'Чаты не найдены' : 'Нет чатов с отключёнными уведомлениями'}</p>
     )}
    </div>
    <p>Уведомления работают, пока Sombra запущена. В браузере они показываются внутри приложения.</p>
   </div>
   {model.busy && (
    <p className="notification-saving flex items-center gap-2" role="status">
     <LoaderCircle size={15} className="animate-spin" />
     Сохраняем…
    </p>
   )}
   {model.error && (
    <p className="notification-settings-error text-destructive" role="alert">
     {model.error}
    </p>
   )}
  </section>
 );
}
