import {create} from 'zustand';
import {persist} from 'zustand/middleware';
export const defaults = {
 search: 'Ctrl+K',
 friends: 'Ctrl+Shift+F',
 settings: 'Ctrl+Comma',
 mic: 'Ctrl+Shift+M',
 deaf: 'Ctrl+Shift+D',
 share: 'Ctrl+Shift+S',
 files: 'Ctrl+Shift+J',
 wallpaperPrevious: '',
 wallpaperNext: ''
};
export type Shortcut = keyof typeof defaults;
export const shortcutNames: Record<Shortcut, string> = {
 search: 'Быстрый поиск',
 friends: 'Друзья',
 settings: 'Настройки',
 mic: 'Микрофон',
 deaf: 'Наушники',
 share: 'Демонстрация экрана',
 files: 'Передача файлов',
 wallpaperPrevious: 'Предыдущие обои',
 wallpaperNext: 'Следующие обои'
};
export const shortcuts = Object.keys(defaults) as Shortcut[];
export const useShortcuts = create(persist(() => defaults, {name: 'sombra.shortcuts.v1'}));
export function combination(event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'code' | 'metaKey'>) {
 if (
  event.metaKey ||
  (!event.ctrlKey && !event.altKey) ||
  !/^(Key[A-Z]|Digit[0-9]|Comma|ArrowLeft|ArrowRight|F\d{1,2})$/.test(event.code)
 )
  return '';
 return [
  event.ctrlKey && 'Ctrl',
  event.altKey && 'Alt',
  event.shiftKey && 'Shift',
  event.code.replace(/^(Key|Digit)/, '')
 ]
  .filter(Boolean)
  .join('+');
}
