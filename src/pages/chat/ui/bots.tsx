import {useState} from 'react';
import {Button} from '@/shared/ui/button';
import {Dialog} from 'radix-ui';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {Input} from '@/shared/ui/input';
import {Bot as BotIcon, Copy, Plus, X} from 'lucide-react';
import {type ChatState} from '@/shared/types';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {BotSettingsDialog} from '@/features/bots';
import {BotToolAccess} from '@/features/bots';
import {useChatBots} from '../model/use-chat-bots';
import '@/features/bots/ui/bots.css';

/** Окно «Подключения»: разметка без логики — строки, права и действия приходят из модели. */
export function Bots({
 error,
 onClearError,
 state,
 refresh,
 onError,
 channel,
 group,
 owner
}: {
 error: string;
 onClearError: () => void;
 state: ChatState;
 refresh: () => Promise<unknown>;
 onError: (message: string) => void;
} & {
 channel: string;
 group?: string;
 owner: boolean;
}) {
 const [creating, setCreating] = useState(false);
 const {rows, managed, name, username, token, busy, copied, createDisabled, actions} = useChatBots({
  state,
  refresh,
  onError,
  channel,
  group,
  owner
 });
 return (
  <section className="bot-settings">
   <div className="flex items-center justify-between gap-3">
    <h3 className="flex items-center gap-2 font-semibold">
     <BotIcon size={20} />
     {group ? 'Боты группы' : 'Боты комнаты'}
    </h3>
    {owner && (
     <Button
      type="button"
      disabled={busy}
      onClick={() => {
       onClearError();
       setCreating(true);
      }}
     >
      <Plus />
      Создать бота
     </Button>
    )}
   </div>
   <p className="text-muted-foreground">
    Боты получают команды и упоминания в группе, а также сообщения в личном чате.
   </p>
   {!creating && !token && error && (
    <p role="alert" className="text-destructive">
     {error}
    </p>
   )}
   {rows.map(row => (
    <article className="bot-installation" key={row.bot.id}>
     <div className="bot-installation-heading">
      <UserAvatar user={row.user} size="sm" presence={false} />
      <div>
       <strong>{row.bot.name}</strong>{' '}
       <small className="bot-badge text-primary rounded-[4px] px-[5px] py-px text-[9px]">БОТ</small>
       {row.bot.username && <p>@{row.bot.username}</p>}
      </div>
     </div>
     <p>{row.status}</p>
     <p>{row.privacy}</p>
     {row.commands.length ? (
      <ul>
       {row.commands.map(command => (
        <li key={command.command}>
         <code>/{command.command.replace(/^\//, '')}</code> — {command.description}
        </li>
       ))}
      </ul>
     ) : (
      <p>Команды: /help</p>
     )}
     <div className="bot-installation-actions">
      {row.settings && (
       <Button variant="outline" type="button" onClick={() => actions.openManagement(row.bot.id)}>
        Настроить бота
       </Button>
      )}
      {row.token && (
       <Button variant="outline" type="button" disabled={busy} onClick={() => actions.rotate(row.bot)}>
        Заменить ключ
       </Button>
      )}
      {row.remove && (
       <Button variant="destructive" type="button" disabled={busy} onClick={() => actions.remove(row.bot)}>
        Отключить
       </Button>
      )}
     </div>
     {row.settings && <BotToolAccess bot={row.bot} state={state} rootBusy={busy} />}
    </article>
   ))}
   {managed && <BotSettingsDialog bot={managed} state={state} refresh={refresh} onClose={actions.closeManagement} />}
   {!rows.length && (
    <div className="text-muted-foreground rounded-xl border border-dashed p-6 text-center">
     Пока нет подключённых ботов
    </div>
   )}
   <Dialog.Root
    open={!!token || (owner && creating)}
    onOpenChange={open => {
     if (!open && !busy && !token) {
      setCreating(false);
      onClearError();
     }
    }}
   >
    <Dialog.Portal>
     <DialogBackdrop className="z-[80]" />
     <DialogSurface className="fixed top-1/2 left-1/2 z-[81] max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border p-6 text-sm">
      <div className="flex items-center justify-between">
       <Dialog.Title className="text-xl font-semibold">{token ? 'Ключ бота' : 'Создать бота'}</Dialog.Title>
       {!token && (
        <Dialog.Close asChild>
         <Button variant="ghost" size="icon" aria-label="Закрыть" disabled={busy}>
          <X />
         </Button>
        </Dialog.Close>
       )}
      </div>
      <Dialog.Description className="text-muted-foreground mt-2">
       {token
        ? 'Ключ виден только сейчас. Сохраните его на машине сервиса бота и не отправляйте в чат.'
        : 'Доступ к инструментам выдаётся отдельно в настройках бота.'}
      </Dialog.Description>
      {error && (
       <p role="alert" className="text-destructive mt-3">
        {error}
       </p>
      )}
      {!token && owner && (
       <form
        className="mt-4 grid gap-4 [&_label]:grid [&_label]:gap-2"
        onSubmit={event => {
         event.preventDefault();
         if (!createDisabled) {
          onClearError();
          actions.create();
         }
        }}
       >
        <label>
         Имя бота
         <Input
          aria-label="Имя бота"
          maxLength={32}
          value={name}
          onChange={event => actions.setName(event.target.value)}
          placeholder="Помощник команды"
         />
        </label>
        {group && (
         <label>
          Уникальное имя
          <Input
           aria-label="Уникальное имя бота"
           maxLength={32}
           value={username}
           onChange={event => actions.setUsername(event.target.value)}
           placeholder="team_bot"
           autoCapitalize="none"
           autoCorrect="off"
          />
         </label>
        )}
        <div className="flex justify-end gap-2 border-t pt-4">
         <Dialog.Close asChild>
          <Button type="button" variant="outline" disabled={busy}>
           Отмена
          </Button>
         </Dialog.Close>
         <Button type="submit" disabled={createDisabled}>
          {busy ? 'Создание…' : 'Создать бота'}
         </Button>
        </div>
       </form>
      )}
      {token && (
       <div className="bot-token">
        <Input type="password" aria-label="Новый ключ бота" readOnly value={token} autoComplete="off" />
        <Button variant="outline" type="button" className="small-button" onClick={actions.copyToken}>
         <Copy size={16} />
         {copied ? 'Скопировано' : 'Скопировать ключ'}
        </Button>
        <Button
         variant="outline"
         type="button"
         onClick={() => {
          setCreating(false);
          actions.setName('');
          actions.setUsername('');
          onClearError();
          actions.dismissToken();
         }}
        >
         Я сохранил ключ
        </Button>
       </div>
      )}
     </DialogSurface>
    </Dialog.Portal>
   </Dialog.Root>
  </section>
 );
}
