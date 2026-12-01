import {useMemo, useState} from 'react';
import emojiData from '@emoji-mart/data/sets/15/native.json';
import {Input} from '@/shared/ui/input';

/** Та же библиотека эмодзи, что используется в редакторе сообщений. */
export function EmojiPicker({onSelect}: {onSelect: (emoji: string) => void}) {
 const [query, setQuery] = useState('');
 const items = useMemo(
  () =>
   Object.entries(emojiData.emojis).filter(([id, item]) =>
    `${id} ${item.name} ${item.keywords.join(' ')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
   ),
  [query]
 );
 return (
  <div className="flex min-h-0 flex-col gap-3">
   <Input
    aria-label="Поиск эмодзи"
    placeholder="Поиск эмодзи"
    value={query}
    onChange={event => setQuery(event.target.value)}
   />
   <div className="grid max-h-60 grid-cols-8 gap-1 overflow-y-auto overscroll-contain" aria-label="Эмодзи">
    {items.map(([id, item]) => (
     <button
      key={id}
      type="button"
      className="hover:bg-accent grid h-8 w-full min-w-0 place-items-center rounded-md text-xl"
      aria-label={item.name}
      title={item.name}
      onClick={() => onSelect(item.skins[0].native)}
     >
      {item.skins[0].native}
     </button>
    ))}
   </div>
   {!items.length && <p className="text-muted-foreground text-sm">Эмодзи не найдены</p>}
  </div>
 );
}
