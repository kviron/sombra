import {LoaderCircle} from 'lucide-react';
import {type ChatPreferences} from '@/shared/types';
import {useNotificationSettings} from '../model/use-notification-settings';
import {Switch} from '@/shared/ui/switch';
import {SettingsField} from '@/shared/ui/settings-field';
import './notification-settings.css';
import '@/shared/ui/account-media-settings.css';

export function NotificationSettings({
 preferences,
 ready,
 onSaved
}: {
 preferences?: ChatPreferences;
 ready: boolean;
 onSaved: (preferences: ChatPreferences) => void;
}) {
 const model = useNotificationSettings({preferences, ready, onSaved});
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
    <h2 className="flex items-center gap-2.5">Отдельные чаты</h2>
    <p>
     Нажмите правой кнопкой на переписку в списке личных сообщений, чтобы отключить или включить её уведомления. Общий
     переключатель имеет приоритет.
    </p>
    <p>
     Когда вы читаете открытый чат, уведомления о нём не дублируются. Старые сообщения не приходят повторно после
     включения.
    </p>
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
