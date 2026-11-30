import {gifService} from '@/entities/gif';
import type {GifProvider} from '@/shared/types/gifs';
import {Input} from '@/shared/ui/input';
import {useGifSearch, type SearchGifs} from '../model/use-gif-search';

const reactions = [
 {emoji: '😂', label: 'Смешно'},
 {emoji: '❤️', label: 'Любовь'},
 {emoji: '👍', label: 'Согласие'},
 {emoji: '👏', label: 'Аплодисменты'},
 {emoji: '😮', label: 'Удивление'},
 {emoji: '🎉', label: 'Праздник'}
];

export function GifPicker({
 provider,
 search = gifService.search,
 disabled,
 onSelect
}: {
 provider: GifProvider;
 search?: SearchGifs;
 disabled: boolean;
 onSelect: (link: string) => void;
}) {
 const {query, setQuery, result} = useGifSearch(search);
 return (
  <>
   <Input
    aria-label="Поиск GIF"
    placeholder={`Search ${provider.name}`}
    value={query}
    maxLength={80}
    onChange={event => setQuery(event.target.value)}
    onKeyDown={event => {
     if (event.key === 'Enter') event.preventDefault();
    }}
   />
   <nav className="expression-tabs my-2 flex flex-wrap gap-1" aria-label="Искать по эмодзи">
    {reactions.map(({emoji, label}) => (
     <button
      key={emoji}
      type="button"
      aria-label={label}
      aria-pressed={query === emoji}
      onClick={() => setQuery(emoji)}
     >
      {emoji}
     </button>
    ))}
   </nav>
   <div aria-busy={!result} aria-label="Результаты поиска GIF">
    {result?.items.length ? (
     <div className="grid max-h-[220px] grid-cols-3 gap-1.5 overflow-y-auto">
      {result.items.map(item => (
       <button
        key={item.link}
        type="button"
        disabled={disabled}
        className="overflow-hidden rounded-md"
        aria-label={item.title}
        title={item.title}
        onClick={() => onSelect(item.link)}
       >
        <video className="block aspect-square w-full object-cover" src={item.preview} autoPlay muted loop playsInline />
       </button>
      ))}
     </div>
    ) : (
     <p role="status">{result ? result.error || 'GIF не найдены.' : 'Загружаем GIF…'}</p>
    )}
   </div>
   <p className="text-muted-foreground mt-2 text-right text-xs">Powered by {provider.name}</p>
  </>
 );
}
