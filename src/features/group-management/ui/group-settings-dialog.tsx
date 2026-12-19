import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {useGroupWallpaperScope, WallpaperSettings, WorkshopCatalog} from '@/entities/wallpaper';
import {publishGroupBackground} from '../model/publish-group-background';
import {canDiscardRole} from '../model/group-roles';
import {SettingsField} from '@/shared/ui/settings-field';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {Dialog} from 'radix-ui';
import {useId, useState, type ReactNode} from 'react';
import {Image, Settings, ShieldCheck, X} from 'lucide-react';
import {canGroup} from '@/entities/group';
import {type ChatState, type Group} from '@/shared/types';
import {AvatarEdit} from '@/shared/ui/avatar-edit';
import type {GroupSettingsSection} from '../model/group-settings';
import {useGroupSettings} from '../model/use-group-settings';
import {OptionsSelect} from '@/shared/ui/select';
import {
 Sidebar,
 SidebarContent,
 SidebarHeader,
 SidebarMenu,
 SidebarMenuButton,
 SidebarMenuItem
} from '@/shared/ui/sidebar';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {GroupRolesPanel} from './group-roles-dialog';
import {GroupBackgroundSettings} from './group-background-settings';
import './group-settings-dialog.css';

export type {GroupSettingsSection} from '../model/group-settings';

export type GroupSettingsDialogProps = {
 group: Group;
 state: ChatState;
 initialSection?: GroupSettingsSection;
 onClose: () => void;
 refresh: () => Promise<ChatState>;
 onError?: (message: string) => void;
 onManageBots?: () => void;
 onManageStickers: (groupId: string) => void;
 diagnostics?: ReactNode;
};
export function GroupSettingsDialog({
 group,
 state,
 initialSection = 'general',
 onClose,
 refresh,
 onError,
 onManageBots,
 onManageStickers,
 diagnostics
}: GroupSettingsDialogProps) {
 const {
  section,
  current,
  member,
  rename,
  avatarAllowed,
  canManageStickers,
  name,
  avatar,
  nameChanged,
  avatarChanged,
  busy,
  rolePending,
  error,
  canSave,
  isCloseBlocked,
  actions
 } = useGroupSettings({group, state, initialSection, refresh, onError});

 const [avatarEditing, setAvatarEditing] = useState(false);
 const [backgroundBusy, setBackgroundBusy] = useState(false);
 const locked = busy || avatarEditing || backgroundBusy;
 const backgroundSupported = state.features?.groupBackground === true;
 const personalScope = useGroupWallpaperScope(state.me.id, current.id);
 const backgroundAvailable = backgroundSupported || !!personalScope;
 const canShareBackground = backgroundSupported && canGroup(current, state.me.id, 'group.background');
 const activeSection = section === 'background' && !backgroundAvailable ? 'general' : section;
 function leave(action: () => void) {
  if (isCloseBlocked() || avatarEditing || backgroundBusy) return;
  if ((nameChanged || avatarChanged) && !window.confirm('Отменить несохранённые изменения группы?')) return;
  if (activeSection !== 'roles' || canDiscardRole()) action();
 }
 function selectSection(next: GroupSettingsSection) {
  if (next !== activeSection && (activeSection !== 'roles' || canDiscardRole())) actions.setSection(next);
 }
 const panelId = useId();
 const sections = [
  {id: 'general', label: 'Общее', icon: Settings, disabled: rolePending || avatarEditing || backgroundBusy},
  {id: 'background', label: 'Фон', icon: Image, disabled: rolePending || locked},
  {id: 'roles', label: 'Роли и разрешения', icon: ShieldCheck, disabled: locked}
 ] as const;
 const visibleSections = sections.filter(item => item.id !== 'background' || backgroundAvailable);
 const title = visibleSections.find(item => item.id === activeSection)?.label;

 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open) leave(onClose);
   }}
  >
   <Dialog.Portal>
    <DialogBackdrop className="modal-backdrop settings-backdrop group-preferences-backdrop">
     <DialogSurface
      className="account-modal group-preferences bg-background text-foreground rounded-xl border text-sm"
      onEscapeKeyDown={event => {
       if (isCloseBlocked() || avatarEditing || backgroundBusy) event.preventDefault();
      }}
     >
      <Sidebar className="settings-sidebar border-r p-3">
       <SidebarHeader className="px-0 pt-0">
        <div className="flex min-h-11 min-w-0 items-center gap-2 px-2">
         <UserAvatar user={current} className="rounded-lg" decorative presence={false} />
         <TooltipLabel content={current.name}>
          <strong className="truncate">{current.name}</strong>
         </TooltipLabel>
        </div>
       </SidebarHeader>
       <SidebarContent>
        <nav aria-label="Настройки группы">
         <SidebarMenu>
          {visibleSections.map(({id, label, icon: Icon, disabled}) => (
           <SidebarMenuItem key={id}>
            <SidebarMenuButton
             size="lg"
             isActive={activeSection === id}
             aria-current={activeSection === id ? 'page' : undefined}
             aria-controls={panelId}
             disabled={disabled}
             onClick={() => selectSection(id)}
            >
             <Icon aria-hidden="true" />
             <span>{label}</span>
            </SidebarMenuButton>
           </SidebarMenuItem>
          ))}
         </SidebarMenu>
        </nav>
       </SidebarContent>
      </Sidebar>
      <article>
       <header className="gap-3 border-b">
        <Dialog.Title className="truncate text-sm font-semibold">{title}</Dialog.Title>
        <Dialog.Description className="sr-only">Настройки группы · {current.name}</Dialog.Description>
        <TooltipLabel content="Закрыть настройки">
         <Dialog.Close asChild>
          <Button
           type="button"
           variant="ghost"
           size="icon-sm"
           disabled={locked || rolePending}
           aria-label="Закрыть настройки группы"
          >
           <X />
          </Button>
         </Dialog.Close>
        </TooltipLabel>
       </header>
       <nav
        className="account-settings-compact group-preferences-compact border-b"
        aria-label="Разделы настроек группы"
       >
        <OptionsSelect
         label="Выбрать раздел настроек группы"
         value={activeSection}
         disabled={locked || rolePending}
         options={visibleSections.map(({id, label}) => ({value: id, label}))}
         onValueChange={id => {
          const next = visibleSections.find(item => item.id === id);
          if (next && !next.disabled) selectSection(next.id);
         }}
        />
       </nav>
       {activeSection === 'roles' ? (
        <GroupRolesPanel
         id={panelId}
         group={current}
         state={state}
         onClose={() => leave(onClose)}
         refresh={refresh}
         onError={onError}
         onBusyChange={actions.setRolePending}
        />
       ) : activeSection === 'background' ? (
        <div id={panelId} className="settings-panel">
         <div className="account-panel-content">
          <section className="settings-form" aria-label="Фон группы">
           {member ? (
            <>
             {personalScope && (
              <div key={personalScope} className="grid gap-3">
               <WallpaperSettings scope={personalScope} group onBusyChange={setBackgroundBusy} />
               <WorkshopCatalog
                scope={personalScope}
                onBusyChange={setBackgroundBusy}
                onShare={
                 canShareBackground
                  ? async (file, signal) => {
                     await publishGroupBackground(current.id, file, () => !signal.aborted);
                     if (!signal.aborted) await refresh();
                    }
                  : undefined
                }
               />
              </div>
             )}
             {backgroundSupported && (
              <GroupBackgroundSettings
               key={state.me.id + ':' + current.id}
               group={current}
               account={state.me.id}
               editable={canShareBackground}
               onBusyChange={setBackgroundBusy}
               refresh={refresh}
              />
             )}
            </>
           ) : (
            <p className="text-muted-foreground text-sm" role="status">
             Группа недоступна.
            </p>
           )}
          </section>
         </div>
        </div>
       ) : (
        <>
         <div id={panelId} className="settings-panel">
          <div className="account-panel-content">
           {!member && (
            <p className="gr-error" role="alert">
             Группа недоступна. Изменения запрещены.
            </p>
           )}
           <section className="settings-form" aria-label="Данные группы">
            <SettingsField
             label="Аватар группы"
             description="PNG, JPEG или WebP до 20 МБ / 32 Мп. Можно использовать эмодзи."
             control={
              <AvatarEdit
               key={current.id}
               value={avatar}
               name={name}
               disabled={busy || !avatarAllowed}
               label="Изменить аватар группы"
               onBusyChange={setAvatarEditing}
               onChange={(value, result) => {
                if (!value) actions.removeAvatar();
                else if (result) actions.applyAvatar(result);
               }}
              />
             }
            />
            <SettingsField
             label={
              <label className="font-medium" htmlFor="gs-name">
               Название группы
              </label>
             }
             control={
              <Input
               id="gs-name"
               value={name}
               maxLength={60}
               disabled={locked || !rename}
               onChange={event => actions.setNameDraft(event.target.value)}
              />
             }
            />
            {!rename && !avatarAllowed && (
             <p className="settings-hint">Изменение названия и аватара доступно по отдельным разрешениям.</p>
            )}
            {member && onManageBots && (
             <SettingsField
              label={<span className="font-medium">Боты</span>}
              control={
               <Button type="button" variant="outline" disabled={locked} onClick={() => leave(onManageBots)}>
                Управление ботами
               </Button>
              }
             />
            )}
            {member && canManageStickers && (
             <SettingsField
              label={<span className="font-medium">Наборы стикеров</span>}
              control={
               <Button
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => leave(() => onManageStickers(current.id))}
               >
                Стикеры группы
               </Button>
              }
             />
            )}
           </section>
           {diagnostics}
          </div>
         </div>
         {(error || rename || avatarAllowed) && (
          <footer className="border-border shrink-0 border-t px-4 py-3">
           {error && (
            <p role="alert" className="gr-error text-destructive">
             {error}
            </p>
           )}
           <div className="flex flex-wrap items-center justify-end gap-2">
            <span role="status" className="settings-hint mr-auto">
             {busy ? 'Сохранение…' : nameChanged || avatarChanged ? 'Есть несохранённые изменения' : ''}
            </span>
            {(rename || avatarAllowed) && (
             <Button type="button" disabled={locked || !canSave} onClick={actions.save}>
              Сохранить
             </Button>
            )}
           </div>
          </footer>
         )}
        </>
       )}
      </article>
     </DialogSurface>
    </DialogBackdrop>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
