import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {Input} from '@/shared/ui/input';
import {useRef, useState} from 'react';
import {Dialog as DialogPrimitive} from 'radix-ui';
import {
 ArrowLeft,
 Bell,
 BellOff,
 ChevronRight,
 File,
 Headphones,
 Image,
 Link2,
 Search,
 Settings,
 UserPlus,
 Users,
 Video,
 X
} from 'lucide-react';
import {type ChatMessage, type ChatState, type Dialog, type User} from '@/shared/types';
import {conversationMaterials, type MaterialCategory} from '@/entities/message';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {Button} from '@/shared/ui/button';
import {peerStatus} from '@/entities/conversation';
import {GroupDialogSettings} from './group-dialog-settings';
import {DialogInvite} from './dialog-invite';
import {useConversationInfo} from '../model/use-conversation-info';
import './conversation-info-dialog.css';

export function participantCount(count: number) {
 const mod = count % 100,
  last = count % 10;
 return `${count} ${mod >= 11 && mod <= 14 ? 'участников' : last === 1 ? 'участник' : last >= 2 && last <= 4 ? 'участника' : 'участников'}`;
}
const categories = [
 {id: 'photos', label: 'Фото', icon: Image},
 {id: 'videos', label: 'Видео', icon: Video},
 {id: 'files', label: 'Файлы', icon: File},
 {id: 'audio', label: 'Аудио', icon: Headphones},
 {id: 'links', label: 'Ссылки', icon: Link2}
] as const;
export type ProfileConversationMaterials = {
 messages: ChatMessage[];
 channel: string;
 onOpen: (category: MaterialCategory) => void;
};
export function ConversationMaterialRows({messages, channel, onOpen}: ProfileConversationMaterials) {
 const items = conversationMaterials(messages, channel);
 if (!items.length) return null;
 return (
  <section className="conversation-info-materials" aria-label="Материалы этой переписки">
   <h3 className="text-muted-foreground mt-4 mb-2 text-[13px] leading-[1.5] font-semibold">Материалы переписки</h3>
   {categories
    .filter(({id}) => items.some(item => item.category === id))
    .map(({id, label, icon: Icon}) => (
     <button
      type="button"
      key={id}
      className="[&>svg]:text-muted-foreground flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-[8px] border-0 bg-transparent px-2 py-2.5 text-left text-sm leading-[1.5] text-inherit [&>svg]:shrink-0"
      data-material-category={id}
      onClick={() => onOpen(id)}
     >
      <Icon size={19} />
      <span className="flex-1">{label}</span>
      <small className="text-muted-foreground text-[13px] leading-[1.5]">
       {items.filter(item => item.category === id).length}
      </small>
      <ChevronRight size={16} />
     </button>
    ))}
   <p className="text-muted-foreground m-2 text-xs leading-[1.5]">
    По сообщениям этой переписки. Недоступные вложения учитываются, если сохранились их метаданные.
   </p>
  </section>
 );
}
type Props = {
 state: ChatState;
 title: string;
 channel: string;
 memberIds: string[];
 avatar?: string;
 channelLabel?: string;
 dialog?: Dialog;
 onSaved?: (owner: string, dialog: Dialog) => Promise<void>;
 onClose: () => void;
 onProfile: (id: string) => void;
 onMaterials: (category: MaterialCategory) => void;
 onSettings?: () => void;
 onInvite?: () => void;
 muted?: boolean;
 notificationBusy?: boolean;
 onToggleNotifications?: () => void;
};

/**
 * Компонент только показывает: черновик, поиск участников и сохранение приходят
 * из модели среза, поэтому здесь нет ни запросов, ни правил доступа.
 */
export function ConversationInfoDialog({
 state,
 title,
 channel,
 memberIds,
 avatar,
 channelLabel,
 dialog,
 onSaved,
 onClose,
 onProfile,
 onMaterials,
 onSettings,
 onInvite,
 muted,
 notificationBusy,
 onToggleNotifications
}: Props) {
 const model = useConversationInfo({chat: state, channel, memberIds, dialog, onSaved});
 const {editing, busy, crop, memberQuery, shown, remote, hint, actions} = model;
 const [view, setView] = useState<'info' | 'members'>('info');
 const [forceSearch, setForceSearch] = useState(false);
 const [inviting, setInviting] = useState(false);
 const membersTrigger = useRef<HTMLButtonElement>(null);
 const returnFocus = useRef<HTMLElement | null>(null);
 const restoreFocus = () => requestAnimationFrame(() => returnFocus.current?.focus());
 const begin = () => {
  returnFocus.current = document.activeElement as HTMLElement;
  actions.begin();
 };
 const search = useRef<HTMLInputElement>(null),
  close = useRef<HTMLButtonElement>(null);
 const canInvite = (!!dialog && model.editable && dialog.members.length < 10 && !!onSaved) || !!onInvite;
 const openMembers = (focus = false) => {
  setView('members');
  setForceSearch(focus);
  if (focus) requestAnimationFrame(() => search.current?.focus());
 };
 const back = () => {
  setView('info');
  setForceSearch(false);
  actions.setMemberQuery('');
  requestAnimationFrame(() => membersTrigger.current?.focus());
 };
 const invite = () => {
  returnFocus.current = document.activeElement as HTMLElement;
  if (onInvite) onInvite();
  else setInviting(true);
 };
 const cancel = actions.cancel;
 const previewName = title,
  previewAvatar = avatar;

 return (
  <DialogPrimitive.Root
   open
   onOpenChange={open => {
    if (!open && !busy && !crop) {
     if (editing) cancel();
     else if (view === 'members') back();
     else onClose();
    }
   }}
  >
   <DialogPrimitive.Portal>
    <DialogBackdrop className="modal-backdrop conversation-info-backdrop" />
    <DialogSurface
     className="conversation-info-dialog conversation-info-positioned fixed top-1/2 left-1/2 z-[1001] flex max-h-[calc(100dvh_-_40px)] w-[min(440px,calc(100vw_-_24px))] [transform:translate(-50%,-50%)] flex-col overflow-hidden"
     aria-describedby={undefined}
     onOpenAutoFocus={event => {
      event.preventDefault();
      close.current?.focus();
     }}
     onEscapeKeyDown={event => {
      if (busy || crop || editing || inviting) event.preventDefault();
     }}
     onInteractOutside={event => {
      if (busy || crop || editing || inviting) event.preventDefault();
     }}
    >
     <header className="border-border flex items-center justify-between border-b px-4 py-3 text-sm leading-[1.5] font-semibold">
      <div className="flex items-center gap-2">
       {view === 'members' && (
        <Button variant="ghost" size="icon-sm" onClick={back} aria-label="Назад к информации о чате">
         <ArrowLeft size={20} />
        </Button>
       )}
       <DialogPrimitive.Title className="m-0 text-sm font-semibold">
        {view === 'members' ? 'Участники' : 'Информация о чате'}
       </DialogPrimitive.Title>
      </div>
      <TooltipLabel content="Закрыть">
       <button
        ref={close}
        type="button"
        className="grid size-11 place-items-center rounded-[8px] border-0 bg-transparent"
        disabled={busy}
        aria-label="Закрыть информацию о чате"
        onClick={onClose}
       >
        <X size={20} />
       </button>
      </TooltipLabel>
     </header>
     <div key={view} className="conversation-info-scroll conversation-info-view overflow-auto px-5 pb-5">
      {view === 'info' && (
       <>
        <div className="conversation-info-identity py-6 text-center">
         <span
          className="conversation-info-avatar bg-card mx-auto mb-3 grid size-20 place-items-center overflow-hidden rounded-[24px] text-[28px] leading-[1.5] font-semibold"
          aria-hidden="true"
         >
          {previewAvatar ? (
           <img src={previewAvatar} alt="" className="size-full object-cover" />
          ) : (
           previewName
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map(word => word[0])
            .join('')
            .toLocaleUpperCase('ru')
          )}
         </span>

         <h2 id="conversation-info-title" className="m-0 text-[22px] leading-[1.3] [overflow-wrap:anywhere]">
          {previewName || 'Название чата'}
         </h2>

         <p className="text-muted-foreground mt-1.5 mb-0 text-sm leading-[1.5]">{participantCount(memberIds.length)}</p>
         {channelLabel && (
          <p className="conversation-info-channel text-muted-foreground mt-3 text-xs leading-[1.5]">
           Канал: {channelLabel} · материалы только этого канала
          </p>
         )}
        </div>
        {dialog?.description && (
         <p className="mb-4 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{dialog.description}</p>
        )}
        {dialog && dialog.members.length > 2 && (
         <div className="mb-4 grid grid-cols-3 gap-2">
          <Button
           variant="secondary"
           className="h-auto flex-col gap-2 py-3"
           disabled={notificationBusy || !onToggleNotifications}
           aria-pressed={muted}
           onClick={onToggleNotifications}
          >
           {muted ? <BellOff size={20} /> : <Bell size={20} />}
           <span className="text-xs">{muted ? 'Включить звук' : 'Уведомления'}</span>
          </Button>
          <Button variant="secondary" className="h-auto flex-col gap-2 py-3" disabled={!model.editable} onClick={begin}>
           <Settings size={20} />
           <span className="text-xs">Настройки</span>
          </Button>
          <Button variant="secondary" className="h-auto flex-col gap-2 py-3" disabled={!canInvite} onClick={invite}>
           <UserPlus size={20} />
           <span className="text-xs">Пригласить</span>
          </Button>
         </div>
        )}
        {onSettings && (
         <button
          className="conversation-info-settings [&>svg]:text-muted-foreground flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-[8px] border-0 bg-transparent px-2 py-2.5 text-left text-sm leading-[1.5] text-inherit [&>svg]:shrink-0 [&>svg:last-child]:ml-auto"
          type="button"
          onClick={onSettings}
         >
          <Settings size={18} />
          Настройки группы
          <ChevronRight size={16} />
         </button>
        )}
        <ConversationMaterialRows messages={state.messages} channel={channel} onOpen={onMaterials} />
       </>
      )}
      <section className="conversation-info-members" aria-label="Участники чата">
       {view === 'info' ? (
        <div className="mt-4 border-t pt-3">
         <div className="hover:bg-accent focus-within:bg-accent relative rounded-lg motion-safe:transition-colors">
          <button
           type="button"
           className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg pr-14 pl-2 text-left text-sm"
           onClick={() => openMembers()}
           ref={membersTrigger}
          >
           <Users size={20} />
           <span className="flex-1">{participantCount(memberIds.length)}</span>
          </button>
          <Button
           variant="ghost"
           size="icon-sm"
           className="absolute top-1/2 right-1 -translate-y-1/2"
           aria-label={canInvite ? 'Пригласить участников' : 'Найти участника'}
           onClick={() => (canInvite ? invite() : openMembers(true))}
          >
           {canInvite ? <UserPlus size={20} /> : <Search size={20} />}
          </Button>
         </div>
        </div>
       ) : (
        <>
         {(memberIds.length > 10 || forceSearch) && (
          <label className="mt-4 flex flex-col gap-2 text-sm">
           Найти участника
           <Input
            ref={search}
            type="search"
            aria-label="Поиск участников по имени, логину или email"
            placeholder="Имя, логин или полный email"
            value={memberQuery}
            maxLength={128}
            onChange={event => actions.setMemberQuery(event.target.value)}
           />
          </label>
         )}
         {memberQuery && (
          <p className="text-muted-foreground my-2 text-xs" role="status" aria-live="polite">
           {hint}
          </p>
         )}
        </>
       )}
       {view === 'members' && model.pending ? (
        <div className="space-y-4 py-4" role="status" aria-label="Поиск участников…">
         {[0, 1, 2].map(item => (
          <div key={item} className="flex items-center gap-3 motion-safe:animate-pulse">
           <span className="bg-muted size-10 rounded-full" />
           <div className="space-y-2">
            <div className="bg-muted h-3 w-24 rounded" />
            <div className="bg-muted h-3 w-36 rounded" />
           </div>
          </div>
         ))}
        </div>
       ) : (
        (view === 'info' ? memberIds.slice(0, 3) : shown).map(id => {
         const user =
          id === state.me.id
           ? state.me
           : state.users.find(item => item.id === id) || remote?.users.find(item => item.id === id);
         return user ? (
          <button
           key={id}
           type="button"
           className="conversation-info-member [&>svg]:text-muted-foreground flex min-h-16 w-full items-center gap-3 rounded-[8px] border-0 bg-transparent px-2 py-2 text-left [&>svg]:shrink-0"
           onClick={() => onProfile(id)}
          >
           <UserAvatar user={user} decorative decoration={user.decorations?.avatar} />
           <span className="flex min-w-0 flex-1 flex-col gap-1">
            <strong className="text-sm leading-[1.5] font-medium [overflow-wrap:anywhere]">
             {user.name}
             {id === state.me.id && (
              <small className="text-muted-foreground text-xs leading-[1.5] font-normal"> · это вы</small>
             )}
            </strong>
            <small
             className="text-muted-foreground text-xs leading-[1.5] font-normal data-[online]:text-emerald-500"
             data-online={user.online || undefined}
            >
             {peerStatus(user)}
            </small>
           </span>
           <ChevronRight size={16} />
          </button>
         ) : (
          <div key={id} className="conversation-info-member is-unavailable [overflow-wrap:anywhere]">
           Участник недоступен
          </div>
         );
        })
       )}
      </section>
     </div>
     {editing && model.editable && (
      <GroupDialogSettings model={model} onClose={actions.cancel} restoreFocus={restoreFocus} />
     )}
     {inviting && dialog && onSaved && (
      <DialogInvite
       key={`${state.me.id}:${dialog.id}`}
       chat={state}
       dialog={dialog}
       onSaved={onSaved}
       onClose={() => setInviting(false)}
       restoreFocus={restoreFocus}
      />
     )}
    </DialogSurface>
   </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
 );
}

export type {User};
