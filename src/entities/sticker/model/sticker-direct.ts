import type {ComposerSuggestion} from '@/shared/lib/composer-suggestions';

export const directStickerCommands: ComposerSuggestion[] = [
 {
  id: 'sticker:direct',
  type: 'command',
  label: '/direct',
  description: 'Отправить описание и референсы сразу генератору стикеров',
  metadata: {insert: '/direct', avatar: '', search: 'direct генерация'}
 }
];

export function directStickerPrompt(text: string) {
 const match = /^\/direct(?:\s+([\s\S]*))?$/.exec(text.trim());
 return match ? (match[1]?.trim() ?? '') : undefined;
}
