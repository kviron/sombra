/** Подсказка поля ввода: участник, команда бота или музыкальная команда. */
export type ComposerSuggestion = {
 id: string;
 type: string;
 label: string;
 description: string;
 metadata: {insert: string; avatar: string; search: string};
};

/** Only the caret's queried fragment is replaced; emails never activate mentions. */
export function composerTrigger(text: string, char: string, caret: number) {
 const before = text.slice(0, caret);
 const match = char === '@' ? /(?:^|[\s([{])@([^\s@]*)$/u.exec(before) : /^\/([\w@-]*)$/u.exec(before);
 if (!match) return null;
 return {query: match[1], offset: caret - match[1].length - 1, endOffset: caret};
}

/** Поиск подсказок по началу любого слова; отключённое поле не предлагает ничего. */
export function filterSuggestions(items: ComposerSuggestion[], query: string, enabled: boolean) {
 if (!enabled) return [];
 const needle = query.toLocaleLowerCase();
 return items
  .filter(item =>
   String(item.metadata.search)
    .toLocaleLowerCase()
    .split(' ')
    .some(part => part.startsWith(needle))
  )
  .slice(0, 12);
}

export const formatter = {
 serialize: (item: {metadata?: Readonly<Record<string, unknown>>}) => String(item.metadata?.insert || ''),
 parse: (text: string) => [{kind: 'text' as const, text}]
};

/** Адаптер подсказок: категории не нужны, поиск общий для упоминаний и команд. */
export function suggestionAdapter(items: ComposerSuggestion[], enabled: boolean) {
 return {
  categories: () => [],
  categoryItems: () => items,
  search: (query: string) => filterSuggestions(items, query, enabled)
 };
}
