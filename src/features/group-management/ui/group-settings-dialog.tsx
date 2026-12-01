import {SettingsField} from '@/shared/ui/settings-field';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {Dialog} from 'radix-ui';
import {useId, type ReactNode} from 'react';
import {Settings, ShieldCheck, X} from 'lucide-react';
import {type ChatState, type Group} from '@/shared/types';
import {ImageCropDialog} from '@/shared/ui/image-crop-dialog';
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
import './group-settings-dialog.css';

export type {GroupSettingsSection} from '../model/group-settings';

export type GroupSettingsDialogProps = {
 group: Group;
 state: ChatState;
 initialSection?: GroupSettingsSection;
 onClose: () => void;
 refresh: () => Promise<ChatState>;
 onError?: (message: string) => void;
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
  cropFile,
  cropOrigin,
  canSave,
  isCloseBlocked,
  actions
 } = useGroupSettings({group, state, initialSection, refresh, onError});

 const panelId = useId();
 const sections = [
  {id: 'general', label: 'Общее', icon: Settings, disabled: rolePending},
  {id: 'roles', label: 'Роли и разрешения', icon: ShieldCheck, disabled: busy}
 ] as const;
 const title = sections.find(item => item.id === section)?.label;

 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !isCloseBlocked()) onClose();
   }}
  >
   <Dialog.Portal>
    <Dialog.Overlay className="modal-backdrop settings-backdrop group-preferences-backdrop">
     <Dialog.Content
      className="account-modal group-preferences bg-background text-foreground rounded-xl border text-sm"
      onEscapeKeyDown={event => {
       if (isCloseBlocked()) event.preventDefault();
      }}
     >
      {cropFile && (
       <ImageCropDialog file={cropFile} kind="avatar" onConfirm={actions.applyAvatar} onClose={actions.closeCrop} />
      )}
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
          {sections.map(({id, label, icon: Icon, disabled}) => (
           <SidebarMenuItem key={id}>
            <SidebarMenuButton
             size="lg"
             isActive={section === id}
             aria-current={section === id ? 'page' : undefined}
             aria-controls={panelId}
             disabled={disabled}
             onClick={() => actions.setSection(id)}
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
           disabled={busy || rolePending}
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
         value={section}
         disabled={busy || rolePending}
         options={sections.map(({id, label}) => ({value: id, label}))}
         onValueChange={id => {
          const next = sections.find(item => item.id === id);
          if (next && !next.disabled) actions.setSection(next.id);
         }}
        />
       </nav>
       {section === 'roles' ? (
        <GroupRolesPanel
         id={panelId}
         group={current}
         state={state}
         onClose={onClose}
         refresh={refresh}
         onError={onError}
         onBusyChange={actions.setRolePending}
        />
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
             label={
              <div className="flex items-center gap-3">
               <UserAvatar
                user={{id: current.id, name, avatar}}
                size="lg"
                className="rounded-xl"
                presence={false}
                decorative
               />
               <div>
                <label htmlFor="gs-avatar" className="font-medium">
                 Аватар группы
                </label>
                <p id="gs-avatar-hint" className="settings-hint">
                 PNG, JPEG или WebP до 20 МБ / 32 Мп. PNG 256 × 256, до 256 КБ.
                </p>
               </div>
              </div>
             }
             control={
              <div className="grid gap-2">
               <Input
                id="gs-avatar"
                type="file"
                className="w-full"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy || !avatarAllowed}
                aria-describedby="gs-avatar-hint"
                onChange={event => {
                 const file = event.target.files?.[0];
                 event.target.value = '';
                 if (file) {
                  cropOrigin.current = event.currentTarget;
                  actions.openCrop(file);
                 }
                }}
               />
               {avatar && avatarAllowed && (
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={actions.removeAvatar}>
                 Удалить аватар
                </Button>
               )}
              </div>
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
               disabled={busy || !rename}
               onChange={event => actions.setNameDraft(event.target.value)}
              />
             }
            />
            {!rename && !avatarAllowed && (
             <p className="settings-hint">Изменение названия и аватара доступно по отдельным разрешениям.</p>
            )}
            {member && canManageStickers && (
             <SettingsField
              label={<span className="font-medium">Наборы стикеров</span>}
              control={
               <Button type="button" variant="outline" disabled={busy} onClick={() => onManageStickers(current.id)}>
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
             <Button type="button" disabled={busy || !canSave} onClick={actions.save}>
              Сохранить
             </Button>
            )}
           </div>
          </footer>
         )}
        </>
       )}
      </article>
     </Dialog.Content>
    </Dialog.Overlay>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
