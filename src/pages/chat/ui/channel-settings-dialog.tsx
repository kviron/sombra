import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {useId, useState} from 'react';
import {X} from 'lucide-react';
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
 const title = confirming ? 'Удалить канал' : 'Настройки канала';
 if (!group || !channel || (!rename && !remove && !diagnostics)) return null;

 function close() {
  if (rename && name.trim() !== channel?.name && !window.confirm('Отменить изменение названия канала?')) return;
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
    <DialogBackdrop className="z-[109]" />
    <DialogSurface
     className="fixed top-1/2 left-1/2 z-[110] flex max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border text-sm"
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
     <div className="gs-main flex min-h-0 min-w-0 flex-col overflow-hidden">
      <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-6 pb-4">
       <div className="min-w-0">
        <Dialog.Title className="text-xl font-[650]">{title}</Dialog.Title>
        <Dialog.Description className="text-muted-foreground truncate">{channel.name}</Dialog.Description>
       </div>
       <Dialog.Close asChild>
        <Button type="button" variant="ghost" size="icon" disabled={chat.busy} aria-label="Закрыть настройки канала">
         <X size={20} />
        </Button>
       </Dialog.Close>
      </header>
      {diagnostics && (rename || remove) && !confirming && (
       <nav aria-label="Разделы настроек канала" className="mx-6 mb-4 flex gap-1">
        <Button
         variant={showDiagnostics ? 'ghost' : 'secondary'}
         aria-pressed={!showDiagnostics}
         disabled={chat.busy}
         onClick={() => setSection('general')}
        >
         Общее
        </Button>
        <Button
         variant={showDiagnostics ? 'secondary' : 'ghost'}
         aria-pressed={showDiagnostics}
         disabled={chat.busy}
         onClick={() => setSection('diagnostics')}
        >
         Диагностика
        </Button>
       </nav>
      )}
      <div className="min-h-0 overflow-auto overscroll-contain px-6 pb-6">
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
         <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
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
             <Button
              type="button"
              variant="ghost"
              className="text-destructive mr-auto"
              disabled={chat.busy}
              onClick={actions.startDeleteChannel}
             >
              Удалить канал
             </Button>
            )}
            <Dialog.Close asChild>
             <Button type="button" variant="outline" disabled={chat.busy}>
              Отмена
             </Button>
            </Dialog.Close>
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
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
