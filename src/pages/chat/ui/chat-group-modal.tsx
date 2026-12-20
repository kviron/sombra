import {Dialog} from 'radix-ui';
import {X} from 'lucide-react';
import {DialogBackdrop, DialogSurface, ModalBackdrop} from '@/shared/ui/dialog-surface';
import {ChannelSettingsDialog} from './channel-settings-dialog';
import {toast} from 'sonner';
import {useState} from 'react';
import {StickerLibrary} from '@/entities/sticker';
import {UserRow} from '@/entities/user';
import {Checkbox} from '@/shared/ui/checkbox';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {Button} from '@/shared/ui/button';
import type {ChatState} from '@/shared/types';
import {Bots} from './bots';
import type {ChatNavigationModel} from '../model/use-chat-navigation';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import type {ChatStateModel} from '../model/use-chat-state';
import {groupInviteCandidates, modalDoneDisabled, modalTitle, selectionFull} from '../model/chat-rules';

type Props = {
 chat: ChatStateModel;
 state: ChatState | null;
 nav: ChatNavigationModel;
 panels: ChatPanelsModel;
};

function InvitePeople({
 candidates,
 selected,
 disabled,
 toggle
}: {
 candidates: ReturnType<typeof groupInviteCandidates>;
 selected: string[];
 disabled: boolean;
 toggle: (id: string, checked: boolean) => void;
}) {
 const [query, setQuery] = useState('');
 const search = query.trim().toLocaleLowerCase('ru');
 const visible = candidates
  .filter(user => user.name.toLocaleLowerCase('ru').includes(search))
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
 return (
  <section aria-label="Выбор участников">
   {candidates.length > 0 && (
    <Input
     type="search"
     aria-label="Поиск пользователей"
     placeholder="Поиск по имени"
     className="mb-2"
     value={query}
     onChange={event => setQuery(event.target.value)}
    />
   )}
   {visible.length ? (
    <ul className="m-0 grid max-h-56 list-none gap-1 overflow-auto p-0">
     {visible.map(user => (
      <li key={user.id} className="hover:bg-accent flex items-center justify-between gap-2 rounded-lg pr-3">
       <UserRow identity={user} menu={false} />
       <Checkbox
        aria-label={`Выбрать ${user.name}`}
        checked={selected.includes(user.id)}
        disabled={disabled || selectionFull(selected, user.id)}
        onCheckedChange={checked => toggle(user.id, checked === true)}
       />
      </li>
     ))}
    </ul>
   ) : (
    <p className="text-muted-foreground text-sm">
     {candidates.length ? 'По этому имени никого не нашли.' : 'Все доступные пользователи уже в группе.'}
    </p>
   )}
  </section>
 );
}

/** Общее окно действий: группа, канал, диалог, приглашение, боты и стикеры группы. */
export function ChatGroupModal({chat, state, nav, panels}: Props) {
 const {modal, name, selected, channelKind, editingChannel, editingGroup, editingGroupData} = panels;
 const [initialKind] = useState(channelKind);
 if (!modal || modal === 'dialog' || modal === 'edit-group') return null;
 if (modal === 'edit-channel' || modal === 'delete-channel')
  return <ChannelSettingsDialog key={editingChannel?.channel.id} chat={chat} state={state} panels={panels} />;
 const {group, channel} = nav;
 const permits = panels.permissions;
 const canCreateText = permits(group, 'channels.create_text');
 const canCreateVoice = permits(group, 'channels.create_voice');
 const inviteCandidates = modal === 'invite' && group && state ? groupInviteCandidates(state.users, group.members) : [];
 const inviteSelection = selected.filter(id => inviteCandidates.some(user => user.id === id));
 const close = () => {
  if (!chat.busy) {
   const dirty =
    modal === 'channel' ? !!name.trim() || channelKind !== initialKind : modal === 'group' && !!name.trim();
   if (
    dirty &&
    !window.confirm(
     modal === 'channel'
      ? 'Отменить создание канала? Введённые данные не сохранятся.'
      : 'Отменить создание группы? Введённые данные не сохранятся.'
    )
   )
    return;
   chat.actions.clearError();
   panels.actions.closeModal();
  }
 };
 if (modal === 'group-stickers')
  return (
   <ModalBackdrop className="modal-backdrop">
    <section
     className="group-modal sombra-dialog-surface flex max-h-[calc(100dvh-32px)] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border p-6"
     role="dialog"
     aria-modal="true"
     aria-label={modalTitle(modal)}
    >
     <header className="mb-4 flex items-center justify-between">
      <h2 className="text-xl font-semibold">{modalTitle(modal)}</h2>
      <Button type="button" variant="ghost" size="icon" aria-label="Закрыть" onClick={close} disabled={chat.busy}>
       <X />
      </Button>
     </header>
     <div className="min-h-0 overflow-auto">
      {state &&
       editingGroup &&
       (permits(editingGroupData, 'stickers.manage') ? (
        <StickerLibrary
         stickers={state.stickers}
         user={state.me.id}
         group={editingGroup.id}
         refresh={chat.actions.refresh}
        />
       ) : (
        <p role="status">Нет права управлять стикерами этой группы.</p>
       ))}
     </div>
     {chat.error && (
      <p className="text-destructive" role="alert">
       {chat.error}
      </p>
     )}
    </section>
   </ModalBackdrop>
  );
 const hasForm = modal !== 'bots';
 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open) close();
   }}
  >
   <Dialog.Portal>
    <DialogBackdrop className="z-[60]" />
    <DialogSurface
     className="group-modal fixed top-1/2 left-1/2 z-[61] flex max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border text-sm"
     aria-describedby={undefined}
     onOpenAutoFocus={event => {
      const input =
       event.currentTarget instanceof HTMLElement &&
       event.currentTarget.querySelector<HTMLInputElement>('input:not([readonly]):not(:disabled)');
      if (input) {
       event.preventDefault();
       input.focus();
      }
     }}
    >
     <header className="flex items-center justify-between gap-4 px-6 pt-6 pb-4">
      <Dialog.Title className="text-xl font-[650]">{modalTitle(modal)}</Dialog.Title>
      <Dialog.Close asChild>
       <Button type="button" variant="ghost" size="icon" aria-label="Закрыть" disabled={chat.busy}>
        <X />
       </Button>
      </Dialog.Close>
     </header>
     {modal === 'bots' && state && channel ? (
      <div className="min-h-0 overflow-auto px-6 pb-6">
       <Bots
        error={chat.error}
        onClearError={chat.actions.clearError}
        state={state}
        refresh={chat.actions.refresh}
        onError={chat.actions.setError}
        channel={channel.id}
        group={group?.id}
        owner={permits(group, 'bots.manage')}
       />
      </div>
     ) : (
      hasForm && (
       <form
        className="flex min-h-0 flex-col"
        onSubmit={event => {
         event.preventDefault();
         void panels.actions.submit();
        }}
       >
        <div className="min-h-0 overflow-auto px-6 pb-5">
         {modal === 'invite' ? (
          <>
           {permits(group, 'members.invite') && (
            <>
             <InvitePeople
              candidates={inviteCandidates}
              selected={inviteSelection}
              disabled={chat.busy}
              toggle={panels.actions.toggleSelected}
             />
             <label className="mt-3 block" htmlFor="invite-email">
              {inviteCandidates.length ? 'Или пригласите по почте' : 'Электронная почта'}
             </label>
             <Input
              id="invite-email"
              type="email"
              placeholder="name@example.com"
              autoComplete="off"
              disabled={chat.busy || inviteSelection.length > 0}
              maxLength={254}
              className="my-2"
              value={name}
              onChange={event => {
               panels.actions.setName(event.target.value);
               chat.actions.clearError();
              }}
             />
            </>
           )}
           {permits(group, 'members.invite') && !!group?.invite && (
            <>
             <p className="mt-4 border-t pt-4">Код приглашения</p>
             <div className="flex items-center gap-2">
              <Input readOnly aria-label="Код приглашения" className="my-2" value={group?.invite || ''} />
              <Button
               type="button"
               size="sm"
               variant="outline"
               onClick={() => {
                if (!permits(group, 'members.invite') || !group?.invite) return;
                void navigator.clipboard
                 .writeText(group.invite)
                 .then(() => toast.success('Код скопирован'))
                 .catch(() => chat.actions.setError('Выделите и скопируйте код вручную'));
               }}
              >
               Скопировать код
              </Button>
             </div>
            </>
           )}
           {group?.rolesRevision !== undefined && permits(group, 'invite.rotate') && (
            <Button
             type="button"
             variant="ghost"
             className="mt-1"
             disabled={chat.busy}
             onClick={() => void nav.actions.rotateInvite()}
            >
             Заменить код приглашения
            </Button>
           )}
          </>
         ) : (
          <>
           <label className="block font-medium">
            {modal === 'join' ? 'Код приглашения' : modal === 'group' ? 'Название группы' : 'Название канала'}
            <Input
             disabled={chat.busy}
             required
             className="my-2"
             aria-label={modal === 'join' ? 'Код приглашения' : 'Название'}
             placeholder={
              modal === 'join' ? 'Введите код' : modal === 'group' ? 'Например, Вечерняя компания' : 'Например, Общий'
             }
             value={name}
             onChange={event => panels.actions.setName(event.target.value)}
             maxLength={modal === 'channel' ? 40 : 60}
            />
           </label>
           {modal === 'channel' && (
            <label className="mt-4 grid gap-2 font-medium">
             Тип канала
             <OptionsSelect
              label="Тип канала"
              value={channelKind}
              onValueChange={panels.actions.setChannelKind}
              options={[
               ...(canCreateText ? [{value: 'text', label: 'Текстовый'}] : []),
               ...(canCreateVoice ? [{value: 'voice', label: 'Голосовой с чатом'}] : [])
              ]}
             />
            </label>
           )}
          </>
         )}
        </div>
        <footer className="shrink-0 border-t px-6 pt-4 pb-6">
         {chat.error && (
          <p role="alert" className="text-destructive mb-3">
           {chat.error}
          </p>
         )}
         <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={chat.busy} onClick={close}>
           Отмена
          </Button>
          {modal === 'invite' && permits(group, 'members.invite') && (
           <Button type="submit" disabled={chat.busy || (!name.trim() && inviteSelection.length === 0)}>
            {chat.busy ? 'Добавление…' : 'Пригласить'}
           </Button>
          )}
          {modal !== 'invite' && (
           <Button
            type="submit"
            disabled={
             !name.trim() ||
             modalDoneDisabled({
              mode: modal,
              busy: chat.busy,
              name,
              selected,
              channelKind,
              editingChannelName: undefined,
              canCreateText,
              canCreateVoice
             })
            }
           >
            {modal === 'join' ? 'Вступить' : modalTitle(modal)}
           </Button>
          )}
         </div>
        </footer>
       </form>
      )
     )}{' '}
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
