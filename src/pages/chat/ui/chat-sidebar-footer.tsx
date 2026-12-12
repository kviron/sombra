import {VoiceConnectionPanel, type RoomMusicModel, type Voice} from '@/features/voice-room';
import {ChatProfileWidget} from '@/widgets/chat-profile';
import type {ChatState} from '@/shared/types';
import {useRef, useState} from 'react';
import {GameActivityCard, RegisterGameDialog, useGameActivity} from '@/features/game-activity';
import {callRoomName, onlineText} from '../model/chat-rules';
import type {ChatCallsModel} from '../model/use-chat-calls';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import './chat-sidebar-footer.css';

type Props = {
 stageActive: boolean;
 state: ChatState | null;
 panels: ChatPanelsModel;
 calls: ChatCallsModel;
 call: Voice;
 music?: RoomMusicModel;
};

export function ChatSidebarFooter({stageActive, state, panels, calls, call, music}: Props) {
 const gameActivity = useGameActivity();
 const [registerGame, setRegisterGame] = useState(false);
 const profileTrigger = useRef<HTMLButtonElement>(null);

 return (
  <footer className="chat-sidebar-footer">
   <ChatProfileWidget
    user={state?.me}
    status={onlineText(state?.me.online)}
    call={call}
    profileTrigger={profileTrigger}
    onOpenProfile={state ? () => panels.actions.openProfile(state.me.id) : undefined}
    onOpenSettings={panels.actions.openSettingsModal}
    onOpenVoiceSettings={() => panels.actions.openSettings('voice')}
    onRegisterGame={gameActivity.status ? () => setRegisterGame(true) : undefined}
   >
    {gameActivity.status?.game && (
     <GameActivityCard
      game={gameActivity.status.game}
      enabled={gameActivity.status.enabled}
      onToggle={gameActivity.setEnabled}
     />
    )}
    {call.room && !stageActive && (
     <div className="chat-sidebar-footer-voice">
      <VoiceConnectionPanel voice={call} roomName={callRoomName(state, calls.calls, call.room)} music={music} />
     </div>
    )}
   </ChatProfileWidget>
   {registerGame && (
    <RegisterGameDialog
     onClose={() => setRegisterGame(false)}
     onRegister={gameActivity.registerCurrent}
     onRestoreFocus={() => profileTrigger.current?.focus()}
    />
   )}
  </footer>
 );
}
