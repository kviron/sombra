import {DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem} from '@/shared/ui/dropdown-menu';
import {Button} from '@/shared/ui/button';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {Input} from '@/shared/ui/input';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {Check, MessageCircle, Ellipsis, UserMinus, UserPlus, X, Search} from 'lucide-react';
import {type ChatState} from '@/shared/types';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {useChatFriends} from '../model/use-chat-friends';

/** Друзья: разметка без логики — вкладка, поиск и действия приходят из модели. */
export function Friends({
 state,
 refresh,
 onError,
 onDialog
}: {state: ChatState; refresh: () => Promise<unknown>; onError: (message: string) => void} & {
 onDialog: (id: string) => void;
}) {
 const {tabs, tab, query, busy, count, incoming, empty, rows, actions} = useChatFriends({
  state,
  refresh,
  onError,
  onDialog
 });
 return (
  <Tabs
   value={tab}
   onValueChange={value => {
    const next = tabs.find(item => item.id === value);
    if (next) actions.setTab(next.id);
   }}
   className="friends-page border-border/60 bg-background/65 mx-auto my-3 block min-h-0 w-[calc(100%-1.5rem)] max-w-[1000px] overflow-auto rounded-xl border px-5 py-3 backdrop-blur-md"
  >
   <TabsList className="h-auto max-w-full flex-wrap" aria-label="Список друзей">
    {tabs.map(item => (
     <TabsTrigger key={item.id} value={item.id}>
      {item.id === 'add' && <UserPlus data-icon="inline-start" />}
      {item.label}
      {item.id === 'pending' && incoming > 0 && <small>{incoming}</small>}
     </TabsTrigger>
    ))}
   </TabsList>
   <div className="relative mt-5">
    <Input
     className="pr-10"
     aria-label="Найти человека"
     placeholder="Поиск по имени"
     value={query}
     onChange={event => actions.setQuery(event.target.value)}
    />
    {query && (
     <Button
      variant="ghost"
      size="icon-sm"
      className="absolute top-1/2 right-1 -translate-y-1/2"
      aria-label="Очистить поиск друзей"
      onClick={() => actions.setQuery('')}
     >
      <X />
     </Button>
    )}
   </div>
   <TabsContent value={tab}>
    <p className="friends-count text-muted-foreground mt-6 mb-3 text-[11px]">
     {count} · {rows.length}
    </p>
    {rows.map(row => (
     <div className="friend-row flex items-center gap-[14px] border-b border-b-[#dce6fa12] py-4" key={row.user.id}>
      <UserAvatar user={row.user} size="md" presence={false} decoration={row.user.decorations?.avatar} />
      <div className="min-w-0 flex-1 wrap-anywhere">
       <strong>{row.user.name}</strong>
       <small>{row.note}</small>
      </div>
      <div className="friend-actions ml-auto flex gap-[10px]">
       {row.kind === 'add' ? (
        <TooltipLabel content="Отправить заявку">
         <button disabled={busy} aria-label="Отправить заявку" onClick={() => actions.request(row.user.id)}>
          <UserPlus size={19} />
         </button>
        </TooltipLabel>
       ) : row.kind === 'friend' ? (
        <>
         <TooltipLabel content="Написать">
          <button disabled={busy} aria-label="Написать" onClick={() => actions.startDialog(row.user)}>
           <MessageCircle size={19} />
          </button>
         </TooltipLabel>
         <DropdownMenu>
          <DropdownMenuTrigger asChild>
           <button type="button" disabled={busy} aria-label={'Действия с другом ' + row.user.name}>
            <Ellipsis size={19} />
           </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
           <DropdownMenuItem
            className="text-destructive"
            onSelect={() => {
             if (window.confirm('Удалить «' + row.user.name + '» из друзей? Переписка сохранится.'))
              actions.remove(row.friendId);
            }}
           >
            <UserMinus />
            Удалить из друзей
           </DropdownMenuItem>
          </DropdownMenuContent>
         </DropdownMenu>
        </>
       ) : (
        <>
         {row.accept && (
          <TooltipLabel content="Принять заявку">
           <button aria-label="Принять заявку" disabled={busy} onClick={() => actions.accept(row.friendId)}>
            <Check size={19} />
           </button>
          </TooltipLabel>
         )}
         <TooltipLabel content="Отклонить или отменить заявку">
          <button
           aria-label="Отклонить или отменить заявку"
           disabled={busy}
           onClick={() => actions.decline(row.friendId)}
          >
           <X size={19} />
          </button>
         </TooltipLabel>
        </>
       )}
      </div>
     </div>
    ))}
    {empty && (
     <div className="friends-empty text-muted-foreground flex min-h-[210px] flex-col items-center justify-center gap-4 text-center">
      {query.trim() ? <Search size={36} /> : <UserPlus size={36} />}
      <h2>{empty.title}</h2>
      <p>{empty.note}</p>
      {empty.add && <Button onClick={() => actions.setTab('add')}>Добавить друга</Button>}
     </div>
    )}
   </TabsContent>
  </Tabs>
 );
}
