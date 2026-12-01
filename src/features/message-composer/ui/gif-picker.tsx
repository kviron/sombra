import {ClipCard, gifService} from '@/entities/gif';
import type {GifProvider, MediaKind} from '@/shared/types/gifs';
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

const searchLabels: Record<MediaKind, string> = {
 gif: 'Поиск GIF',
 clip: 'Поиск клипов',
 meme: 'Поиск мемов',
 sticker: 'Поиск стикеров KLIPY'
};

export function GifPicker({
 provider,
 kind = 'gif',
 search = gifService.search,
 disabled,
 onSelect
}: {
 provider: GifProvider;
 kind?: MediaKind;
 search?: SearchGifs;
 disabled: boolean;
 onSelect: (link: string) => void;
}) {
 const {query, setQuery, result} = useGifSearch(search, kind);
 return (
  <>
   <Input
    aria-label={searchLabels[kind]}
    placeholder={kind === 'sticker' ? searchLabels[kind] : `Search ${provider.name}`}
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
   <div className="gif-results" aria-busy={!result} aria-label="Результаты поиска медиа">
    {result?.items.length ? (
     <div className={kind === 'sticker' ? 'sticker-grid grid' : 'gif-grid'}>
      {result.items.map(item =>
       item.kind === 'clip' ? (
        <ClipCard
         key={item.link}
         item={item}
         disabled={disabled}
         onSelect={() => onSelect(item.link)}
         className="gif-tile"
        />
       ) : (
        <button
         key={item.link}
         type="button"
         disabled={disabled}
         className={kind === 'sticker' ? undefined : 'gif-tile'}
         aria-label={item.title}
         title={item.title}
         onClick={() => onSelect(item.link)}
        >
         {kind === 'sticker' ? (
          <img src={item.preview} alt="" loading="lazy" className="block h-full w-full object-contain p-1" />
         ) : item.previewType === 'image' || item.kind === 'meme' ? (
          <img
           src={item.preview}
           alt=""
           loading="lazy"
           className="block w-full object-cover"
           style={{aspectRatio: item.width > 0 && item.height > 0 ? `${item.width} / ${item.height}` : '4 / 3'}}
          />
         ) : (
          <video
           className="block w-full object-cover"
           style={{aspectRatio: item.width > 0 && item.height > 0 ? `${item.width} / ${item.height}` : '4 / 3'}}
           src={item.preview}
           autoPlay
           muted
           loop
           playsInline
          />
         )}
        </button>
       )
      )}
     </div>
    ) : (
     <p role="status">{result ? result.error || 'Ничего не найдено.' : 'Загружаем…'}</p>
    )}
   </div>
   <p className="gif-provider text-muted-foreground text-right text-xs">Powered by {provider.name}</p>
  </>
 );
}
