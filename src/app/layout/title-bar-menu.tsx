import type {ReactNode} from 'react';
import {Menubar} from '@base-ui/react/menubar';
import {Menu} from '@base-ui/react/menu';
import {ArrowLeftRight, Info, LogOut, RefreshCw, UserRound} from 'lucide-react';

const item =
 'data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground flex min-h-6 cursor-default items-center gap-1.5 rounded-sm px-1.5 py-0.5 whitespace-nowrap outline-none [&>svg]:size-3.5 [&>svg]:shrink-0';

function TitleMenu({label, children}: {label: string; children: ReactNode}) {
 return (
  <Menu.Root>
   <Menu.Trigger className="glass-paper-control text-muted-foreground hover:bg-accent hover:text-foreground data-[popup-open]:bg-accent data-[popup-open]:text-foreground focus-visible:ring-ring h-6 shrink-0 rounded-sm px-2 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-1">
    {label}
   </Menu.Trigger>
   <Menu.Portal>
    <Menu.Positioner align="start" sideOffset={4} className="z-[1100]" data-no-drag>
     <Menu.Popup className="glass-raised glass-paper border-glass-line text-popover-foreground min-w-36 rounded-md border p-0.5 text-xs shadow-md outline-none">
      {children}
     </Menu.Popup>
    </Menu.Positioner>
   </Menu.Portal>
  </Menu.Root>
 );
}

type Props = {
 version: string;
 onProfile?: () => void;
 onLogout?: () => void;
 onSwitchAccount?: () => void;
 onCheckUpdates: () => void;
 onStickers?: () => void;
};

export function TitleBarMenu({version, onProfile, onLogout, onSwitchAccount, onCheckUpdates, onStickers}: Props) {
 return (
  <Menubar aria-label="Меню приложения" modal={false} className="flex items-center gap-0.5" data-no-drag>
   {onProfile && (
    <TitleMenu label="Пользователь">
     <Menu.Item className={item} onClick={onProfile}>
      <UserRound aria-hidden /> Профиль
     </Menu.Item>
     {onSwitchAccount && (
      <Menu.Item className={item} onClick={onSwitchAccount}>
       <ArrowLeftRight aria-hidden /> Сменить аккаунт
      </Menu.Item>
     )}
     <Menu.Separator className="bg-border my-1 h-px" />
     <Menu.Item className={item} onClick={onLogout}>
      <LogOut aria-hidden /> Выйти
     </Menu.Item>
    </TitleMenu>
   )}
   {onStickers && (
    <TitleMenu label="Мастерская">
     <Menu.Item className={item} onClick={onStickers}>
      Стикеры
     </Menu.Item>
    </TitleMenu>
   )}
   <TitleMenu label="О программе">
    <Menu.Item className={item} onClick={onCheckUpdates}>
     <RefreshCw aria-hidden /> Проверить обновления
    </Menu.Item>
    <Menu.Separator className="bg-border my-1 h-px" />
    <Menu.Item disabled className="text-muted-foreground flex min-h-6 items-center gap-1.5 px-1.5 py-0.5 tabular-nums">
     <Info aria-hidden className="size-3.5 shrink-0" /> Версия {version}
    </Menu.Item>
   </TitleMenu>
  </Menubar>
 );
}
