import {ShortcutSettings} from './shortcut-settings';
import {dialogName} from '../model/chat-rules';
import {useLayoutEffect, type ReactNode, type RefObject} from 'react';
import {AccountSecurity} from '@/features/account-security';
import {ProfileDecorationPicker} from '@/features/profile-decoration';
import {ProfileMediaDialog} from '@/features/profile-media';
import {AccountSettingsModal, accountSections} from '@/features/account-settings';
import {DesktopAccountMenu} from '@/features/desktop-accounts';
import {AttachmentCacheSettings} from '@/features/account-storage';
import {DiagnosticsSettings, type McpSettingsModel, type VoiceDiagnosticModel} from '@/features/account-diagnostics';
import {NotificationSettings} from '@/features/account-notifications';
import {AiAgentSettings} from '@/features/ai-agent-settings';
import {UpdateSettings} from '@/features/updates';
import {ServerSettings} from '@/features/server-settings';
import {VoiceSettings, SettingsCallControls} from '@/features/voice-room';
import type {Voice} from '@/features/voice-room';
import type {ChatState} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {SettingsField} from '@/shared/ui/settings-field';
import {Switch} from '@/shared/ui/switch';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import type {ChatStateModel} from '../model/use-chat-state';

type Props = {
 chat: ChatStateModel;
 state: ChatState | null;
 panels: ChatPanelsModel;
 call: Voice;
 panelRef: RefObject<HTMLDivElement | null>;
 appearanceSettings: ReactNode;
 participantsOnlyWhenOpen: boolean;
 onParticipantsOnlyWhenOpenChange: (value: boolean) => void;
 mcp: McpSettingsModel;
 voiceDiagnostic: VoiceDiagnosticModel;
};

/** Окно настроек аккаунта: раздел выбирается панелью, содержимое — срезами ниже. */
export function ChatSettingsModal({
 chat,
 state,
 panels,
 call,
 panelRef,
 appearanceSettings,
 participantsOnlyWhenOpen,
 onParticipantsOnlyWhenOpenChange,
 mcp,
 voiceDiagnostic
}: Props) {
 const accountSection = panels.accountSection;
 const serverAdministration = state?.features?.serverAdministration === true;
 useLayoutEffect(() => {
  if (panelRef.current) panelRef.current.scrollTop = 0;
 }, [accountSection, panelRef]);

 if (!panels.settings) return null;
 const showAccountSettings =
  accountSection === 'profile' || accountSection === 'security' || accountSection === 'sessions';
 return (
  <AccountSettingsModal
   me={state?.me}
   sections={serverAdministration ? accountSections : accountSections.filter(item => item.id !== 'server')}
   section={panels.accountSection}
   onSection={panels.actions.setAccountSection}
   onEditProfile={panels.actions.openOwnProfile}
   accountSwitcher={<DesktopAccountMenu />}
   callControls={call.room && <SettingsCallControls voice={call} />}
   onLogout={panels.actions.logout}
   onClose={panels.actions.closeSettings}
   panelRef={panelRef}
  >
   {panels.accountSection === 'ai-agent' && state ? (
    <AiAgentSettings
     key={state.me.id}
     preferences={state.chatPreferences}
     onSaved={preferences => chat.actions.applyChatPreferences(state.me.id, preferences)}
    />
   ) : panels.accountSection === 'shortcuts' ? (
    <ShortcutSettings />
   ) : panels.accountSection === 'appearance' ? (
    appearanceSettings
   ) : accountSection === 'overlay' ? (
    <section className="grid gap-3 text-sm">
     <h3 className="font-semibold">Оверлей в игре</h3>
     <p className="text-muted-foreground">
      В игре нажмите <kbd className="bg-muted text-foreground rounded border px-1.5 py-0.5">Ctrl + Shift + Пробел</kbd>,
      чтобы открыть переписку и управление звонком. Нажмите Esc, чтобы вернуться к игре.
     </p>
     <SettingsField
      className="border-b py-3"
      label="Скрывать участников при закрытом оверлее"
      htmlFor="overlay-participants-only-when-open"
      control={
       <Switch
        id="overlay-participants-only-when-open"
        checked={participantsOnlyWhenOpen}
        onCheckedChange={onParticipantsOnlyWhenOpenChange}
       />
      }
     />
     <figure className="grid gap-2">
      <figcaption className="text-muted-foreground">Во время игры · оверлей закрыт</figcaption>
      <div className="from-primary/20 via-muted to-primary/5 relative min-h-36 overflow-hidden rounded-xl border bg-linear-to-br p-3">
       {participantsOnlyWhenOpen ? (
        <p className="text-muted-foreground absolute inset-0 grid place-items-center">Список скрыт</p>
       ) : (
        <div className="bg-popover/90 grid w-fit gap-2 rounded-lg p-3 text-xs shadow-sm">
         {['Вы', 'Александр'].map((name, i) => (
          <div key={name} className="flex items-center gap-2">
           <span
            className={'bg-muted grid size-6 place-items-center rounded-full ' + (i ? 'ring-2 ring-emerald-500' : '')}
           >
            {name[0]}
           </span>
           {name}
          </div>
         ))}
        </div>
       )}
      </div>
     </figure>
    </section>
   ) : panels.accountSection === 'diagnostics' ? (
    <DiagnosticsSettings
     mcp={mcp}
     voice={state?.features?.voiceDiagnostics ? voiceDiagnostic : undefined}
     inCall={!!call.room}
    />
   ) : panels.accountSection === 'updates' ? (
    <UpdateSettings inCall={!!call.room || call.busy} />
   ) : panels.accountSection === 'notifications' ? (
    <NotificationSettings
     key={state?.me.id}
     dialogs={state?.dialogs.map(dialog => ({id: dialog.id, name: dialogName(state, dialog)})) ?? []}
     preferences={state?.chatPreferences}
     ready={!!state}
     onSaved={preferences => {
      if (state) chat.actions.applyChatPreferences(state.me.id, preferences);
     }}
    />
   ) : panels.accountSection === 'storage' ? (
    <AttachmentCacheSettings key={state?.me.id || 'loading'} ready={!!state} onChanged={chat.actions.refresh} />
   ) : panels.accountSection === 'voice' ? (
    <VoiceSettings voice={call} />
   ) : accountSection === 'server' && serverAdministration ? (
    <ServerSettings key={state?.me.id} />
   ) : null}
   {(showAccountSettings || panels.profileEditor) && (
    <AccountSecurity
     key={state?.me.id}
     state={state}
     refresh={chat.actions.refresh}
     section={accountSection}
     profileOpen={panels.profileEditor}
     onProfileOpenChange={open => {
      if (!open) panels.actions.closeOwnProfile();
     }}
     onMediaSaved={chat.actions.mediaSaved}
     mediaDialog={ProfileMediaDialog}
     decorationPicker={ProfileDecorationPicker}
    />
   )}
   {accountSection === 'profile' && (
    <section aria-labelledby="account-access-heading" className="mt-6 grid gap-3 border-t pt-6">
     <h2 id="account-access-heading" className="text-sm font-semibold">
      Вход и безопасность
     </h2>
     <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => panels.actions.setAccountSection('security')}>
       Пароль и безопасность
      </Button>
      <Button variant="outline" onClick={() => panels.actions.setAccountSection('sessions')}>
       Активные сеансы
      </Button>
     </div>
    </section>
   )}
  </AccountSettingsModal>
 );
}
