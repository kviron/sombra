import {VoiceQuickSettings, type Voice} from '@/features/voice-room';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {Button} from '@/shared/ui/button';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {EntityContextMenu} from '@/shared/ui/entity-context-menu';
import type {User} from '@/shared/types';
import {Gamepad2, HeadphoneOff, Headphones, Mic, MicOff, Settings} from 'lucide-react';
import type {ReactNode, Ref} from 'react';
import './chat-profile-widget.css';

export function ChatProfileWidget({
 user,
 status,
 call,
 profileTrigger,
 onOpenProfile,
 onOpenSettings,
 onOpenVoiceSettings,
 onRegisterGame,
 children
}: {
 user?: User;
 status: string;
 call: Voice;
 profileTrigger?: Ref<HTMLButtonElement>;
 onOpenProfile?: () => void;
 onOpenSettings: () => void;
 onOpenVoiceSettings: () => void;
 onRegisterGame?: () => void;
 children?: ReactNode;
}) {
 const microphoneOff = call.muted || call.deaf;
 return (
  <div className="chat-profile-widget glass-composer glass-paper">
   {children}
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
       onClick={onOpenProfile}
      >
       {user ? (
        <UserAvatar user={user} size="md" decoration={user.decorations?.avatar} />
       ) : (
        <span className="avatar" aria-hidden="true" />
       )}
       <span className="profile-name min-w-0 flex-1">
        <strong>{user?.name || 'Загрузка…'}</strong>
        <small className="text-muted-foreground mt-[3px] block truncate text-[11px]">{status}</small>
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
     <VoiceQuickSettings voice={call} kind="input" onSettings={onOpenVoiceSettings} />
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
     <VoiceQuickSettings voice={call} kind="output" onSettings={onOpenVoiceSettings} />
    </div>
    <TooltipLabel content="Настройки пользователя">
     <Button
      variant="ghost"
      size="icon-xs"
      type="button"
      className="shrink-0"
      aria-label="Настройки пользователя"
      onClick={onOpenSettings}
     >
      <MotionIcon icon={Settings} kind="settings" size={19} />
     </Button>
    </TooltipLabel>
   </div>
  </div>
 );
}
