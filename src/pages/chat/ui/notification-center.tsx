import {useState} from 'react';
import {useStore} from 'zustand';
import {AtSign, Bell, Check, PhoneMissed, Settings, UserPlus, X} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '@/shared/ui/button';
import {Badge} from '@/shared/ui/badge';
import {Popover, PopoverContent, PopoverTrigger} from '@/shared/ui/popover';
import {TooltipLabel} from '@/shared/ui/tooltip';
import type {ChatState} from '@/shared/types';
import type {ChatCallsModel} from '../model/use-chat-calls';
import type {ChatNavigationModel} from '../model/use-chat-navigation';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import {dialogName, unreadBadge} from '../model/chat-rules';
import {createChatFriendsModel} from '../model/chat-friends';
import {chatSnapshotActions} from '../model/chat-state';

export function NotificationCenter({
 state,
 nav,
 calls,
 panels
}: {
 state: ChatState;
 nav: ChatNavigationModel;
 calls: ChatCallsModel;
 panels: ChatPanelsModel;
}) {
 const [open, setOpen] = useState(false);
 const [friends] = useState(createChatFriendsModel);
 const busy = useStore(friends.store, s => s.busy);
 const requests = state.friends.filter(f => !f.accepted && f.to === state.me.id);
 const missed = calls.missed.filter(call => state.dialogs.some(d => d.id === call.dialog));
 const mentions = [
  ...state.dialogs
   .filter(d => d.unreadMentionCount)
   .map(d => ({
    id: d.id,
    name: dialogName(state, d),
    count: d.unreadMentionCount!,
    open: () => nav.actions.openDialog(d.id)
   })),
  ...state.groups.flatMap(g =>
   g.channels
    .filter(c => c.unreadMentionCount)
    .map(c => ({
     id: c.id,
     name: g.name + ' / ' + c.name,
     count: c.unreadMentionCount!,
     open: () => nav.actions.openGroup(g.id, c.id)
    }))
  )
 ];
 const total = requests.length + missed.length + mentions.reduce((sum, m) => sum + m.count, 0);
 const respond = (friendId: string, accept: boolean) =>
  void friends.actions[accept ? 'accept' : 'decline']({
   friendId,
   refresh: chatSnapshotActions.refresh,
   onError: message => toast.error(message)
  });
 const go = (action: () => void) => {
  setOpen(false);
  action();
 };
 const row = 'hover:bg-accent flex min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm';
 return (
  <Popover open={open} onOpenChange={setOpen}>
   <TooltipLabel content="Центр уведомлений">
    <PopoverTrigger asChild>
     <Button
      type="button"
      className="server glass-paper-control relative h-10 min-h-10 w-10 rounded-xl"
      size="icon-lg"
      variant="ghost"
      aria-label={'Центр уведомлений' + (total ? ' · ' + total : '')}
     >
      <Bell />
      {!!total && (
       <Badge className="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 text-[10px]">{unreadBadge(total)}</Badge>
      )}
     </Button>
    </PopoverTrigger>
   </TooltipLabel>
   <PopoverContent
    side="right"
    align="start"
    collisionPadding={12}
    aria-label="Центр уведомлений"
    className="flex max-h-[min(520px,calc(100dvh-48px))] w-[min(368px,calc(100vw-96px))] flex-col overflow-hidden rounded-xl p-0"
   >
    <header className="flex items-center gap-1 border-b py-3 pr-3 pl-4">
     <h2 className="mr-auto font-semibold">Уведомления</h2>
     <Button
      size="icon-sm"
      variant="ghost"
      aria-label="Настройки уведомлений"
      onClick={() => go(() => panels.actions.openSettings('notifications'))}
     >
      <Settings />
     </Button>
     <Button size="icon-sm" variant="ghost" aria-label="Закрыть уведомления" onClick={() => setOpen(false)}>
      <X />
     </Button>
    </header>
    <div className="min-h-0 overflow-auto p-2">
     {!total && (
      <div className="text-muted-foreground grid justify-items-center gap-2 px-4 py-8 text-center text-sm">
       <Bell size={24} />
       <strong className="text-foreground">Новых уведомлений нет</strong>
       <p>Здесь появятся упоминания, пропущенные звонки и заявки в друзья.</p>
      </div>
     )}
     {requests.map(f => {
      const name = nav.userName(f.from);
      return (
       <div key={f.id} className="flex items-center gap-2 px-3 py-2 text-sm">
        <UserPlus className="text-primary shrink-0" size={18} />
        <span className="min-w-0 flex-1">
         <strong className="block truncate">{name}</strong>
         <span className="text-muted-foreground text-xs">Заявка в друзья</span>
        </span>
        <Button
         variant="secondary"
         size="icon-sm"
         aria-label={'Принять заявку от ' + name}
         disabled={busy}
         onClick={() => respond(f.id, true)}
        >
         <Check />
        </Button>
        <Button
         size="icon-sm"
         variant="ghost"
         aria-label={'Отклонить заявку от ' + name}
         disabled={busy}
         onClick={() => respond(f.id, false)}
        >
         <X />
        </Button>
       </div>
      );
     })}
     {missed.map(call => (
      <div key={call.id} className="flex items-center gap-1 pr-3">
       <button
        className={row + ' flex-1'}
        onClick={() =>
         go(() => {
          calls.dismissMissed(call.id);
          nav.actions.openDialog(call.dialog);
         })
        }
       >
        <PhoneMissed className="text-destructive shrink-0" size={18} />
        <span className="min-w-0">
         <strong className="block truncate">{nav.userName(call.caller)}</strong>
         <span className="text-muted-foreground text-xs">
          Пропущенный звонок ·{' '}
          {new Date(call.created_at * 1000).toLocaleTimeString('ru', {hour: '2-digit', minute: '2-digit'})}
         </span>
        </span>
       </button>
       <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Скрыть пропущенный звонок"
        onClick={() => calls.dismissMissed(call.id)}
       >
        <X />
       </Button>
      </div>
     ))}
     {mentions.map(m => (
      <button key={m.id} className={row + ' w-full'} onClick={() => go(m.open)}>
       <AtSign className="text-primary shrink-0" size={18} />
       <span className="min-w-0 flex-1">
        <strong className="block truncate">{m.name}</strong>
        <span className="text-muted-foreground text-xs">Вас упомянули</span>
       </span>
       <Badge>{unreadBadge(m.count)}</Badge>
      </button>
     ))}
    </div>
   </PopoverContent>
  </Popover>
 );
}
