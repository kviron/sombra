import {useEffect, useState} from 'react';
import type {GifItem, MediaKind} from '@/shared/types/gifs';

export type SearchGifs = (query: string, kind?: MediaKind) => Promise<GifItem[]>;

export function useGifSearch(search: SearchGifs, kind: MediaKind = 'gif') {
 const [query, setQuery] = useState('');
 const [result, setResult] = useState<{query: string; kind: MediaKind; items: GifItem[]; error?: string}>();
 const term = query.trim();

 useEffect(() => {
  let active = true;
  const timer = window.setTimeout(
   () => {
    void search(term, kind)
     .then(items => {
      if (active) setResult({query: term, kind, items});
     })
     .catch(() => {
      if (active) setResult({query: term, kind, items: [], error: 'Поиск медиа временно недоступен.'});
     });
   },
   term ? 550 : 0
  );
  return () => {
   active = false;
   window.clearTimeout(timer);
  };
 }, [search, term, kind]);

 return {query, setQuery, result: result?.query === term && result.kind === kind ? result : undefined};
}
