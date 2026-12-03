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
import {StickerLibrary} from '@/entities/sticker';
import {ServerSettings} from '@/features/server-settings';
import {StickerAiPanel} from './sticker-ai-panel';
import {StickerAgentPanel} from './sticker-agent-panel';
import {VoiceSettings} from '@/features/voice-room';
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
   ) : panels.accountSection === 'appearance' ? (
    appearanceSettings
   ) : accountSection === 'overlay' ? (
    <SettingsField
     className="border-b py-3"
     label="Показывать список участников только в открытом оверлее"
     htmlFor="overlay-participants-only-when-open"
     control={
      <Switch
       id="overlay-participants-only-when-open"
       checked={participantsOnlyWhenOpen}
       onCheckedChange={onParticipantsOnlyWhenOpenChange}
      />
     }
    />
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
   ) : panels.accountSection === 'stickers' && state ? (
    <StickerLibrary
     key={`${state.me.id}:${panels.stickerAgentDestination?.sequence ?? 0}`}
     stickers={state.stickers}
     user={state.me.id}
     catalog={state.stickerCatalogSupported}
     editingSupported={state.features?.stickerPackEditing}
     initialAiPackId={panels.stickerAgentDestination?.packId}
     renderPackAgent={
      state.features?.stickerAgent
       ? packId => (
          <StickerAgentPanel
           key={packId}
           state={state}
           packId={packId}
           initialChatId={
            packId === panels.stickerAgentDestination?.packId ? panels.stickerAgentDestination.chatId : undefined
           }
          />
         )
       : undefined
     }
     renderAiDrafts={
      state.features?.stickerDrafts
       ? (target, onSaved) => <StickerAiPanel state={state} target={target} onSaved={onSaved} />
       : undefined
     }
     settingsLayout
     refresh={chat.actions.refresh}
    />
   ) : null}
   {(showAccountSettings || panels.profileEditor) && (
    <AccountSecurity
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
