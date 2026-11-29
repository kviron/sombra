import {useId, useState} from 'react';
import {Activity, Settings, X} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {RoomDiagnosticSettings} from '@/features/account-diagnostics';
import type {ChatState} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {modalDoneDisabled} from '../model/chat-rules';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import type {ChatStateModel} from '../model/use-chat-state';

export function ChannelSettingsDialog({
 chat,
 state,
 panels
}: {
 chat: ChatStateModel;
 state: ChatState | null;
 panels: ChatPanelsModel;
}) {
 const {actions, editingChannel, editingChannelGroup: group, name, permissions} = panels;
 const channel = group?.channels.find(item => item.id === editingChannel?.channel.id);
 const rename = permissions(group, 'channels.rename');
 const remove = permissions(group, 'channels.delete');
 const diagnostics =
  channel?.kind === 'voice' && state?.features?.voiceRoomDiagnostics && permissions(group, 'voice.diagnostics.manage');
 const [section, setSection] = useState<'general' | 'diagnostics'>(rename || remove ? 'general' : 'diagnostics');
 const nameId = useId();
 const confirming = panels.modal === 'delete-channel';
 const showDiagnostics = diagnostics && section === 'diagnostics' && !confirming;
 const title = confirming ? 'Удалить канал' : showDiagnostics ? 'Диагностика' : 'Общее';
 if (!group || !channel || (!rename && !remove && !diagnostics)) return null;

 function close() {
  chat.actions.clearError();
  actions.closeModal();
 }

 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !chat.busy) {
     if (confirming) actions.backToEditChannel();
     else close();
    }
   }}
  >
   <Dialog.Portal>
    <Dialog.Overlay className="group-roles-overlay" />
    <Dialog.Content
     className="group-roles-dialog group-settings-dialog fixed top-1/2 left-1/2 z-[110] [transform:translate(-50%,-50%)] overflow-hidden rounded-[16px]"
     onEscapeKeyDown={event => {
      if (chat.busy) event.preventDefault();
     }}
     onCloseAutoFocus={event => {
      const trigger = document.querySelector<HTMLElement>(`[data-channel-settings="${CSS.escape(channel.id)}"]`);
      if (trigger) {
       event.preventDefault();
       trigger.focus({preventScroll: true});
      }
     }}
    >
     <aside className="gs-sidebar border-border bg-card min-w-0 overflow-auto border-r px-3 py-6">
      <div className="gs-group-name text-muted-foreground px-3 pb-5 font-semibold [overflow-wrap:anywhere]">
       {channel.name}
      </div>
      <nav className="grid gap-1.5 [&_svg]:shrink-0" aria-label="Настройки канала">
       {(rename || remove) && (
        <Button
         type="button"
         variant={showDiagnostics ? 'ghost' : 'secondary'}
         aria-current={showDiagnostics ? undefined : 'page'}
         className="justify-start"
         disabled={chat.busy}
         onClick={() => {
          if (confirming) actions.backToEditChannel();
          setSection('general');
         }}
        >
         <Settings size={18} />
         Общее
        </Button>
       )}
       {diagnostics && (
        <Button
         type="button"
         variant={showDiagnostics ? 'secondary' : 'ghost'}
         aria-current={showDiagnostics ? 'page' : undefined}
         className="justify-start"
         disabled={chat.busy}
         onClick={() => {
          if (confirming) actions.backToEditChannel();
          setSection('diagnostics');
         }}
        >
         <Activity size={18} />
         Диагностика
        </Button>
       )}
      </nav>
     </aside>
     <div className="gs-main flex min-h-0 min-w-0 flex-col overflow-hidden">
      <header className="gs-header flex shrink-0 items-start justify-between gap-4 p-6">
       <div>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description>Настройки канала · {channel.name}</Dialog.Description>
       </div>
       <Dialog.Close asChild>
        <Button type="button" variant="ghost" size="icon" disabled={chat.busy} aria-label="Закрыть настройки канала">
         <X size={20} />
        </Button>
       </Dialog.Close>
      </header>
      <div className="gs-content min-h-0 overflow-auto overscroll-contain px-6 pb-6">
       {showDiagnostics ? (
        <RoomDiagnosticSettings group={group} roomId={channel.id} refresh={chat.actions.refresh} />
       ) : (
        <form
         className="grid gap-4"
         onSubmit={event => {
          event.preventDefault();
          if (!chat.busy && (confirming ? remove : rename && name.trim() && name.trim() !== channel.name))
           void actions.submit();
         }}
        >
         {confirming ? (
          <p>Канал «{channel.name}» и все его сообщения будут удалены без возможности восстановления.</p>
         ) : rename ? (
          <div className="grid gap-2">
           <label htmlFor={nameId}>Название канала</label>
           <Input
            id={nameId}
            value={name}
            onChange={event => actions.setName(event.target.value)}
            maxLength={40}
            disabled={chat.busy}
            required
           />
          </div>
         ) : null}
         {chat.error && (
          <p role="alert" className="text-destructive text-sm">
           {chat.error}
          </p>
         )}
         <div className="flex flex-wrap justify-end gap-2">
          {confirming ? (
           <>
            <Button type="button" variant="outline" disabled={chat.busy} onClick={actions.backToEditChannel}>
             Отмена
            </Button>
            <Button type="submit" variant="destructive" disabled={chat.busy || !remove}>
             {chat.busy ? 'Удаление…' : 'Удалить канал'}
            </Button>
           </>
          ) : (
           <>
            {remove && (
             <Button type="button" variant="destructive" disabled={chat.busy} onClick={actions.startDeleteChannel}>
              Удалить канал
             </Button>
            )}
            {rename && (
             <Button
              type="submit"
              disabled={modalDoneDisabled({
               mode: 'edit-channel',
               busy: chat.busy,
               name,
               selected: [],
               channelKind: channel.kind,
               editingChannelName: channel.name,
               canCreateText: false,
               canCreateVoice: false
              })}
             >
              {chat.busy ? 'Сохранение…' : 'Сохранить'}
             </Button>
            )}
           </>
          )}
         </div>
        </form>
       )}
      </div>
     </div>
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
