import {VoiceConnectionPanel, VoiceQuickSettings, type RoomMusicModel, type Voice} from '@/features/voice-room';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {Button} from '@/shared/ui/button';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {EntityContextMenu} from '@/shared/ui/entity-context-menu';
import type {ChatState} from '@/shared/types';
import {Gamepad2, HeadphoneOff, Headphones, Mic, MicOff, Settings} from 'lucide-react';
import {useRef, useState, type Ref} from 'react';
import {GameActivityCard, RegisterGameDialog, useGameActivity} from '@/features/game-activity';
import {callRoomName, onlineText} from '../model/chat-rules';
import type {ChatCallsModel} from '../model/use-chat-calls';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import './chat-sidebar-footer.css';

type Props = {
 state: ChatState | null;
 panels: ChatPanelsModel;
 calls: ChatCallsModel;
 call: Voice;
 music?: RoomMusicModel;
};

export function ChatSidebarFooter({state, panels, calls, call, music}: Props) {
 const gameActivity = useGameActivity();
 const [registerGame, setRegisterGame] = useState(false);
 const profileTrigger = useRef<HTMLButtonElement>(null);

 return (
  <footer className="chat-sidebar-footer">
   {gameActivity.status?.game && (
    <GameActivityCard
     game={gameActivity.status.game}
     enabled={gameActivity.status.enabled}
     onToggle={gameActivity.setEnabled}
    />
   )}
   {call.room && (
    <div className="chat-sidebar-footer-voice">
     <VoiceConnectionPanel voice={call} roomName={callRoomName(state, calls.calls, call.room)} music={music} />
    </div>
   )}
   <ChatProfileControls
    state={state}
    panels={panels}
    call={call}
    profileTrigger={profileTrigger}
    onRegisterGame={gameActivity.status ? () => setRegisterGame(true) : undefined}
   />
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

function ChatProfileControls({
 state,
 panels,
 call,
 profileTrigger,
 onRegisterGame
}: Pick<Props, 'state' | 'panels' | 'call'> & {
 profileTrigger: Ref<HTMLButtonElement>;
 onRegisterGame?: () => void;
}) {
 const microphoneOff = call.muted || call.deaf;
 return (
  <div className="profile flex items-center">
   <EntityContextMenu
    actions={onRegisterGame ? [{label: 'Добавить игру', icon: Gamepad2, onSelect: onRegisterGame}] : []}
   >
    <TooltipLabel content="Открыть свой профиль">
     <Button
      ref={profileTrigger}
      variant="ghost"
      size="icon-xs"
      type="button"
      className="profile-self"
      aria-label="Открыть свой профиль"
      onClick={() => state && panels.actions.openProfile(state.me.id)}
     >
      {state ? (
       <UserAvatar user={state.me} size="md" decoration={state.me.decorations?.avatar} />
      ) : (
       <span className="avatar" aria-hidden="true" />
      )}
      <span className="profile-name min-w-0 flex-1">
       <strong>{state?.me.name || 'Загрузка…'}</strong>
       <small className="text-muted-foreground mt-[3px] block truncate text-[11px]">
        {onlineText(state?.me.online)}
       </small>
      </span>
     </Button>
    </TooltipLabel>
   </EntityContextMenu>
   <div className="voice-device-control">
    <TooltipLabel content={microphoneOff ? 'Включить микрофон' : 'Выключить микрофон'}>
     <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Микрофон"
      aria-pressed={microphoneOff}
      onClick={call.toggleMic}
     >
      {microphoneOff ? (
       <MotionIcon icon={MicOff} kind="device" size={18} className="text-red-400" />
      ) : (
       <MotionIcon icon={Mic} kind="device" size={18} />
      )}
     </Button>
    </TooltipLabel>
    <VoiceQuickSettings voice={call} kind="input" onSettings={() => panels.actions.openSettings('voice')} />
   </div>
   <div className="voice-device-control">
    <TooltipLabel content={call.deaf ? 'Включить звук' : 'Отключить звук'}>
     <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Наушники"
      aria-pressed={call.deaf}
      onClick={call.toggleDeaf}
     >
      {call.deaf ? (
       <MotionIcon icon={HeadphoneOff} kind="device" size={18} className="text-red-400" />
      ) : (
       <MotionIcon icon={Headphones} kind="device" size={18} />
      )}
     </Button>
    </TooltipLabel>
    <VoiceQuickSettings voice={call} kind="output" onSettings={() => panels.actions.openSettings('voice')} />
   </div>
   <TooltipLabel content="Настройки пользователя">
    <Button
     variant="ghost"
     size="icon-xs"
     type="button"
     className="shrink-0"
     aria-label="Настройки пользователя"
     onClick={panels.actions.openSettingsModal}
    >
     <MotionIcon icon={Settings} kind="settings" size={19} />
    </Button>
   </TooltipLabel>
  </div>
 );
}
