import {tauri} from '@/shared/api';

export const desktopAccountService = {
 list: tauri.commands.desktopAccounts.list,
 select: tauri.commands.desktopAccounts.select
};
