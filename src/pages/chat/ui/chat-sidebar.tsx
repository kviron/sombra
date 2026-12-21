import {NavigationSidebarSurface} from '@/shared/ui/navigation-sidebar';
import {useShortcuts} from '../model/shortcuts';
import {NotificationCenter} from './notification-center';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {DialogListRow} from '@/features/conversation-list';
import {UnreadMentionBadge} from '@/entities/conversation';
import {VoiceInviteDialog, VoiceParticipants} from '@/features/voice-room';
import {useRef, useState} from 'react';
import type {Voice} from '@/features/voice-room';
import {EntityContextMenu} from '@/shared/ui/entity-context-menu';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {Button} from '@/shared/ui/button';
import {Badge} from '@/shared/ui/badge';
import {Avatar} from 'radix-ui';
import {Input} from '@/shared/ui/input';
import {Skeleton} from '@/shared/ui/skeleton';
import {
 Activity,
 Home,
 LogOut,
 MessageCircle,
 Plus,
 Search,
 Settings,
 ShieldCheck,
 UserPlus,
 Users,
 Volume2,
 X
} from 'lucide-react';
import type {Channel, ChatState} from '@/shared/types';
import type {ChatNavigationModel} from '../model/use-chat-navigation';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import type {ChatCallsModel} from '../model/use-chat-calls';
import {ChatGroupHeader} from './chat-group-header';
import {
 dialogEmptyText,
 dialogName,
 dialogPeer,
 incomingFriendRequests,
 unreadBadge,
 unreadLabel
} from '../model/chat-rules';

type Props = {
 state: ChatState | null;
 loading: boolean;
 nav: ChatNavigationModel;
 panels: ChatPanelsModel;
 calls: ChatCallsModel;
 call: Voice;
};

/** Кнопка рейла групп: размер и форма одинаковы у «Домой», групп и создания. */
const serverClass = 'server glass-paper-control relative h-10 min-h-10 w-10 rounded-[12px] text-[21px]';
const channelClass =
 'glass-paper-control channel hover:bg-transparent aria-[current=page]:font-semibold dark:hover:bg-transparent';
const channelRowClass =
 'channel-row hover:bg-foreground/5 has-[[aria-current=page]]:bg-foreground/10 mb-px flex min-w-0 items-center rounded-lg';

function DialogListSkeleton() {
 return ['w-2/5', 'w-3/5', 'w-1/3', 'w-1/2'].map(width => (
  <div key={width} className="dialog-row flex items-center" aria-hidden="true">
   <Skeleton className="size-10 shrink-0 rounded-full" />
   <div className="flex min-w-0 flex-1 flex-col gap-2">
    <Skeleton className={'h-3 ' + width} />
    <Skeleton className="h-2 w-3/4" />
   </div>
  </div>
 ));
}

/** Список переписок и каналов рядом с рейлом групп. */
export function ChatSidebar({state, loading, nav, panels, calls, call}: Props) {
 const {home, group, channel, dialogs, dialogSearch, friends} = nav;
 const showDialogSkeleton = loading && !dialogSearch.trim();
 const [inviteTarget, setInviteTarget] = useState<{group: string; channel: string}>();
 const inviteTrigger = useRef<HTMLButtonElement>(null);
 const groupChannels = group?.channels || [];
 const inviteChannel =
  !home && inviteTarget && group?.id === inviteTarget.group
   ? groupChannels.find(item => item.id === inviteTarget.channel && item.kind === 'voice')
   : undefined;
 const channelSettings = (target: Channel) =>
  nav.permits(group, 'channels.rename') ||
  nav.permits(group, 'channels.delete') ||
  (target.kind === 'voice' &&
   state?.features?.voiceRoomDiagnostics &&
   nav.permits(group, 'voice.diagnostics.manage')) ? (
   <TooltipLabel content="Настроить канал">
    <Button
     variant="ghost"
     size="icon-sm"
     type="button"
     className="glass-paper-control channel-settings text-muted-foreground mr-[3px] h-7 w-7 shrink-0 rounded-[5px]"
     data-channel-settings={target.id}
     aria-label={`Настроить канал ${target.name}`}
     onClick={() => panels.actions.startEditChannel(target)}
    >
     <MotionIcon icon={Settings} kind="settings" size={16} />
    </Button>
   </TooltipLabel>
  ) : null;

 return (
  <>
   <NavigationSidebarSurface className="channel-sidebar">
    {home ? (
     <header className="dialog-search-header sidebar-header flex shrink-0 items-center gap-2 border-b px-2.5">
      <div className="relative min-w-0 flex-1">
       <Search
        aria-hidden="true"
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
       />
       <Input
        className="glass-paper-control pr-8 pl-8"
        aria-label="Поиск переписок"
        placeholder="Поиск"
        value={dialogSearch}
        onChange={event => nav.actions.setDialogSearch(event.target.value)}
       />
       {dialogSearch && (
        <Button
         type="button"
         variant="ghost"
         size="icon-xs"
         className="absolute top-1/2 right-1 -translate-y-1/2"
         aria-label="Очистить поиск переписок"
         onClick={() => nav.actions.setDialogSearch('')}
        >
         <X />
        </Button>
       )}
      </div>
      <TooltipLabel content="Новый диалог">
       <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        className="glass-paper-control new-dialog h-[30px] w-[26px] shrink-0 rounded-[8px]"
        aria-label="Новый диалог"
        onClick={() => panels.actions.openModal('dialog')}
       >
        <Plus size={19} />
       </Button>
      </TooltipLabel>
     </header>
    ) : (
     <ChatGroupHeader nav={nav} panels={panels} userId={state?.me.id} />
    )}
    <div className="channel-list flex-1 overflow-auto">
     {home ? (
      <>
       <Button
        type="button"
        variant="ghost"
        className={'glass-paper-control friends-nav ' + (friends ? 'selected' : '')}
        aria-pressed={friends}
        onClick={() => nav.actions.selectChannel('friends')}
       >
        <Users size={20} />
        <span>Друзья</span>
        {!!incomingFriendRequests(state) && <small>{incomingFriendRequests(state)}</small>}
       </Button>
       <div className="category flex items-center gap-1">
        <span className="glass-paper-label">Личные сообщения</span>
       </div>
       {showDialogSkeleton && (
        <p className="sr-only" role="status">
         {dialogEmptyText({search: '', ready: false})}
        </p>
       )}
       <div className="dialog-list flex flex-col gap-0.5" aria-label="Переписки" aria-busy={showDialogSkeleton}>
        {showDialogSkeleton && <DialogListSkeleton />}
        {state &&
         dialogs.map(dialog => {
          const row = nav.listRow(dialog);
          return (
           <DialogListRow
            readReceiptsSupported={state.readReceiptsSupported}
            key={dialog.id}
            dialog={dialog}
            name={dialogName(state, dialog)}
            peer={dialogPeer(state, dialog)}
            last={row.last}
            meId={state.me.id}
            active={dialog.id === channel?.id}
            preferences={row.preferences}
            busy={row.busy}
            onSelect={() => nav.actions.selectChannel(dialog.id)}
            onUpdate={patch => void nav.actions.changeDialogPreferences(dialog.id, patch)}
           />
          );
         })}
       </div>
       {!showDialogSkeleton && !dialogs.length && (state || loading) && (
        <p className="glass-paper-label dialog-empty text-muted-foreground px-2 py-4 text-[13px] leading-[1.6]">
         {dialogEmptyText({search: dialogSearch, ready: !!state})}
        </p>
       )}
      </>
     ) : (
      <>
       <div className="category channel-category flex items-center gap-1">
        <span className="glass-paper-label">Текстовые каналы</span>
        {nav.permits(group, 'channels.create_text') && (
         <TooltipLabel content="Добавить канал">
          <Button
           variant="ghost"
           size="icon-sm"
           type="button"
           className="glass-paper-control ml-auto"
           aria-label="Добавить канал"
           onClick={() => panels.actions.openModal('channel')}
          >
           <Plus />
          </Button>
         </TooltipLabel>
        )}
       </div>
       {groupChannels
        .filter(item => item.kind === 'text')
        .map(item => (
         <div className={channelRowClass} key={item.id}>
          <Button
           variant="ghost"
           size="default"
           type="button"
           aria-current={item.id === channel?.id ? 'page' : undefined}
           className={channelClass}
           onClick={() => nav.actions.selectChannel(item.id)}
          >
           <MessageCircle className="shrink-0" />
           <span className="truncate">{item.name}</span>
           <UnreadMentionBadge count={item.unreadMentionCount} />
          </Button>
          {channelSettings(item)}
         </div>
        ))}
       <div className="category channel-category flex items-center gap-1">
        <span className="glass-paper-label">Голосовые каналы</span>
        {nav.permits(group, 'channels.create_voice') && (
         <TooltipLabel content="Добавить голосовой канал">
          <Button
           variant="ghost"
           size="icon-sm"
           className="glass-paper-control ml-auto"
           type="button"
           aria-label="Добавить голосовой канал"
           onClick={() => {
            panels.actions.openModal('channel');
            panels.actions.setChannelKind('voice');
           }}
          >
           <Plus />
          </Button>
         </TooltipLabel>
        )}
       </div>
       {groupChannels
        .filter(item => item.kind === 'voice')
        .map(item => (
         <div className="voice-channel" key={item.id}>
          <div className={channelRowClass}>
           <Button
            variant="ghost"
            size="default"
            type="button"
            aria-current={item.id === channel?.id ? 'page' : undefined}
            className={channelClass}
            key={item.id}
            onClick={() => nav.actions.selectChannel(item.id)}
            onDoubleClick={() => {
             nav.actions.selectChannel(item.id);
             if (call.room !== item.id && !call.busy) void call.join(item.id);
            }}
           >
            {item.diagnosticsRun ? (
             <Activity className="text-primary shrink-0" aria-label="Диагностика включена" />
            ) : (
             <Volume2 className="shrink-0" />
            )}
            <span className="truncate">{item.name}</span>
            <UnreadMentionBadge count={item.unreadMentionCount} />
           </Button>
           {group && (
            <TooltipLabel content="Пригласить в голосовой канал">
             <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="glass-paper-control channel-settings text-muted-foreground"
              aria-label={`Пригласить в голосовой канал «${item.name}»`}
              aria-haspopup="dialog"
              onClick={event => {
               inviteTrigger.current = event.currentTarget;
               setInviteTarget({group: group.id, channel: item.id});
              }}
             >
              <UserPlus />
             </Button>
            </TooltipLabel>
           )}
           {channelSettings(item)}
          </div>
          <VoiceParticipants
           voice={call}
           room={item.id}
           title={item.name}
           me={state?.me}
           users={state?.users || []}
           presence={state?.voicePresence?.[item.id]}
           volumeForUser={calls.volumeForUser}
           setUserVolume={calls.setUserVolume}
          />
         </div>
        ))}
       {!group && <p className="glass-paper-label">Создайте группу или вступите по приглашению.</p>}
      </>
     )}
    </div>
   </NavigationSidebarSurface>
   {state && group && inviteChannel && (
    <VoiceInviteDialog
     key={inviteChannel.id}
     group={group}
     channel={inviteChannel}
     users={state.users}
     ownId={state.me.id}
     onClose={() => setInviteTarget(undefined)}
     onRestoreFocus={() => inviteTrigger.current?.focus()}
    />
   )}
  </>
 );
}

export function ChatServerRail({state, nav, panels, calls}: Pick<Props, 'state' | 'nav' | 'panels' | 'calls'>) {
 const {home, group} = nav;
 const groups = state?.groups || [];
 const shortcut = useShortcuts(s => s.search);
 return (
  <nav
   className="server-rail flex shrink-0 [scrollbar-width:none] flex-col items-center gap-2 overflow-auto bg-transparent"
   aria-label="Группы"
  >
   <TooltipLabel content="Личные сообщения">
    <Button
     variant="ghost"
     size="icon-lg"
     type="button"
     className={serverClass + ' ' + (home && !nav.workshop ? 'active' : '')}
     aria-label="Личные сообщения"
     onClick={nav.actions.openHome}
    >
     <Home size={22} aria-hidden="true" />
    </Button>
   </TooltipLabel>
   {state && (
    <TooltipLabel content={'Быстрый поиск · ' + shortcut}>
     <Button
      size="icon-lg"
      variant="ghost"
      className={serverClass}
      aria-label="Быстрый поиск"
      onClick={() => window.dispatchEvent(new Event('sombra:search'))}
     >
      <Search />
     </Button>
    </TooltipLabel>
   )}
   {state && <NotificationCenter key={state.me.id} state={state} nav={nav} calls={calls} panels={panels} />}
   <div className="rail-line border-border w-7 border-t" />
   {state &&
    groups.map(g => {
     const unread = g.channels.reduce((total, channel) => total + (channel.unreadCount ?? 0), 0);
     const label = unread > 0 ? `${g.name}. ${unreadLabel(unread)}` : g.name;
     return (
      <EntityContextMenu
       key={g.id}
       actions={[
        ...(nav.canEdit(g)
         ? [{label: 'Настройки группы', icon: Settings, onSelect: () => panels.actions.editGroup(g)}]
         : []),
        {
         label: 'Роли и права',
         icon: ShieldCheck,
         onSelect: () => panels.actions.openRoles(g.id, 'roles')
        },
        ...(g.rolesRevision !== undefined && g.owner !== state.me.id
         ? [{label: 'Покинуть группу', icon: LogOut, onSelect: () => void nav.actions.leaveGroup(g)}]
         : [])
       ]}
      >
       <TooltipLabel content={label}>
        <Button
         variant="ghost"
         size="icon-lg"
         type="button"
         className={serverClass + ' ' + (!nav.workshop && !home && group?.id === g.id ? 'active' : '')}
         aria-label={label}
         onClick={() => nav.actions.selectGroup(g.id)}
        >
         <Avatar.Root className="relative flex size-full items-center justify-center">
          {g.avatar && <Avatar.Image className="size-full rounded-lg object-cover" src={g.avatar} alt="" />}
          <Avatar.Fallback className="grid size-full place-items-center rounded-lg">
           {g.name.slice(0, 2)}
          </Avatar.Fallback>
          {unread > 0 && (
           <span
            aria-hidden="true"
            className="bg-background pointer-events-none absolute -end-1 -top-1.5 rounded-full p-px"
           >
            <Badge className="h-4 min-w-4 px-0.5 py-0 text-[10px] leading-none font-semibold tabular-nums">
             {unreadBadge(unread)}
            </Badge>
           </span>
          )}
         </Avatar.Root>
        </Button>
       </TooltipLabel>
      </EntityContextMenu>
     );
    })}
   <TooltipLabel content="Создать группу">
    <Button
     variant="ghost"
     size="icon-lg"
     type="button"
     className={serverClass}
     aria-label="Создать группу"
     onClick={() => panels.actions.openModal('group')}
    >
     <Plus />
    </Button>
   </TooltipLabel>
   <TooltipLabel content="Вступить по приглашению">
    <Button
     variant="ghost"
     size="icon-lg"
     type="button"
     className={serverClass}
     aria-label="Вступить по приглашению"
     onClick={() => panels.actions.openModal('join')}
    >
     <Users />
    </Button>
   </TooltipLabel>
  </nav>
 );
}
