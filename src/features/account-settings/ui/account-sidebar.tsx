import {highlightSetting} from './highlight-setting';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {useState, type ReactNode} from 'react';
import {LogOut, Pencil, Search} from 'lucide-react';
import {
 Sidebar,
 SidebarHeader,
 SidebarContent,
 SidebarFooter,
 SidebarMenu,
 SidebarMenuItem,
 SidebarMenuButton
} from '@/shared/ui/sidebar';
import {Separator} from '@/shared/ui/separator';
import {Input} from '@/shared/ui/input';
import {UserAvatar} from '@/shared/ui/user-avatar';
import type {User} from '@/shared/types';
import type {AccountMenuItem} from '../model/sections';
import './account-sidebar.css';

/** Меню окна настроек: показывает разделы, которые ему передали, и фильтрует их поиском. */
export function AccountSidebar<T extends string>({
 sections,
 me,
 name,
 avatar,
 section,
 onSection,
 onEditProfile,
 accountSwitcher,
 onLogout
}: {
 sections: readonly AccountMenuItem<T>[];
 me?: User;
 name: string;
 avatar?: string;
 section: T;
 onSection: (section: T) => void;
 onEditProfile: () => void;
 accountSwitcher?: ReactNode;
 onLogout: () => void;
}) {
 const [query, setQuery] = useState('');
 const filtered = sections.filter(item =>
  [item.label, item.keywords].join(' ').toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru'))
 );
 return (
  <Sidebar className="settings-sidebar border-r p-3">
   <SidebarHeader className="px-0 pt-0">
    <SidebarMenu>
     <SidebarMenuItem className="flex items-center gap-1">
      <SidebarMenuButton
       className="settings-identity h-11 min-w-0 flex-1"
       aria-label="Редактировать профиль"
       aria-haspopup="dialog"
       onClick={onEditProfile}
      >
       <UserAvatar
        user={me ?? {id: name, name, avatar}}
        size="md"
        presence={false}
        decorative
        decoration={me?.decorations?.avatar}
       />
       <span className="grid min-w-0 flex-1">
        <TooltipLabel content={name}>
         <strong className="truncate">{name}</strong>
        </TooltipLabel>
        <span className="text-muted-foreground truncate text-xs">Редактировать профиль</span>
       </span>
       <Pencil aria-hidden="true" className="ml-auto" />
      </SidebarMenuButton>
      {accountSwitcher}
     </SidebarMenuItem>
    </SidebarMenu>
   </SidebarHeader>
   <div className="relative mb-2">
    <Search
     size={16}
     aria-hidden="true"
     className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
    />
    <Input
     className="pl-9"
     type="search"
     aria-label="Поиск по настройкам"
     placeholder="Поиск по настройкам"
     onKeyDown={event => {
      if (event.key === 'Enter' && filtered.length) {
       event.preventDefault();
       onSection(filtered[0].id);
       highlightSetting(query);
      }
     }}
     value={query}
     onChange={event => setQuery(event.target.value)}
    />
   </div>
   <SidebarContent>
    <nav className="settings-section-navigation" aria-label="Настройки учётной записи">
     {!filtered.length && (
      <p className="settings-search-empty" role="status">
       Ничего не найдено
      </p>
     )}
     <SidebarMenu className="gap-0.75">
      {filtered.map(({id, label, icon: Icon}) => (
       <SidebarMenuItem key={id}>
        <SidebarMenuButton
         size="lg"
         className="min-h-11 py-2"
         isActive={section === id}
         aria-current={section === id ? 'page' : undefined}
         aria-controls="account-panel"
         onClick={() => {
          onSection(id);
          highlightSetting(query);
         }}
        >
         <Icon />
         <span>{label}</span>
        </SidebarMenuButton>
       </SidebarMenuItem>
      ))}
     </SidebarMenu>
    </nav>
   </SidebarContent>
   <SidebarFooter className="px-0 pb-0">
    <Separator />
    <SidebarMenu>
     <SidebarMenuItem>
      <SidebarMenuButton size="lg" onClick={onLogout}>
       <LogOut />
       <span>Выйти из аккаунта</span>
      </SidebarMenuButton>
     </SidebarMenuItem>
    </SidebarMenu>
   </SidebarFooter>
  </Sidebar>
 );
}
