import {ModalBackdrop, ModalSurface} from '@/shared/ui/dialog-surface';
import {TooltipLabel} from '@/shared/ui/tooltip';
import type {ReactNode, Ref} from 'react';
import {LogOut, Pencil, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {OptionsSelect} from '@/shared/ui/select';
import type {User} from '@/shared/types';
import type {AccountMenuItem, AccountSection} from '../model/sections';
import {AccountSidebar} from './account-sidebar';

/**
 * Окно настроек аккаунта: оболочка без бизнес-логики — подложка, сайдбар разделов
 * и место под содержимое. Содержимое раздела приходит слотом из страницы,
 * которая связывает этот срез с фичами разделов.
 */
export function AccountSettingsModal({
 sections,
 me,
 section,
 onSection,
 onEditProfile,
 accountSwitcher,
 callControls,
 onLogout,
 onClose,
 panelRef,
 children
}: {
 sections: readonly AccountMenuItem<AccountSection>[];
 me?: User;
 section: AccountSection;
 onSection: (section: AccountSection) => void;
 onEditProfile: () => void;
 accountSwitcher?: ReactNode;
 callControls?: ReactNode;
 onLogout: () => void;
 onClose: () => void;
 panelRef?: Ref<HTMLDivElement>;
 children: ReactNode;
}) {
 return (
  <ModalBackdrop className="modal-backdrop settings-backdrop" onClick={onClose}>
   <ModalSurface
    role="dialog"
    aria-modal="true"
    aria-labelledby="account-settings-title"
    className="account-modal bg-background text-foreground rounded-xl border text-sm"
    data-section={section}
    onClick={e => e.stopPropagation()}
   >
    <AccountSidebar
     sections={sections}
     me={me}
     avatar={me?.avatar}
     name={me?.name || ''}
     section={section}
     onSection={onSection}
     onEditProfile={onEditProfile}
     accountSwitcher={accountSwitcher}
     onLogout={onLogout}
    />
    <article>
     <header className="border-b">
      <h1 id="account-settings-title" className="text-sm font-semibold">
       {sections.find(item => item.id === section)?.label}
      </h1>
      {callControls}
      <TooltipLabel content="Закрыть настройки">
       <Button variant="ghost" size="icon-sm" aria-label="Закрыть настройки" onClick={onClose}>
        <X />
       </Button>
      </TooltipLabel>
     </header>
     <nav className="account-settings-compact" aria-label="Разделы настроек">
      <OptionsSelect
       label="Выбрать раздел настроек"
       value={section}
       options={sections.map(item => ({value: item.id, label: item.label}))}
       onValueChange={value => {
        const item = sections.find(item => item.id === value);
        if (item) onSection(item.id);
       }}
      />
      <Button
       type="button"
       variant="ghost"
       size="icon"
       aria-label="Редактировать профиль"
       aria-haspopup="dialog"
       onClick={onEditProfile}
      >
       <Pencil />
      </Button>
      {accountSwitcher}
      <Button type="button" variant="ghost" size="icon" aria-label="Выйти из аккаунта" onClick={onLogout}>
       <LogOut />
      </Button>
     </nav>
     <div id="account-panel" ref={panelRef}>
      <div className="account-panel-content">{children}</div>
     </div>
    </article>
   </ModalSurface>
  </ModalBackdrop>
 );
}
