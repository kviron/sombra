import {useEffect, useState} from 'react';
import type {GifItem} from '@/shared/types/gifs';

export type SearchGifs = (query: string) => Promise<GifItem[]>;

export function useGifSearch(search: SearchGifs) {
 const [query, setQuery] = useState('');
 const [result, setResult] = useState<{query: string; items: GifItem[]; error?: string}>();
 const term = query.trim();

 useEffect(() => {
  let active = true;
  const timer = window.setTimeout(
   () => {
    void search(term)
     .then(items => {
      if (active) setResult({query: term, items});
     })
     .catch(() => {
      if (active) setResult({query: term, items: [], error: 'Поиск GIF временно недоступен.'});
     });
   },
   term ? 550 : 0
  );
  return () => {
   active = false;
   window.clearTimeout(timer);
  };
 }, [search, term]);

 return {query, setQuery, result: result?.query === term ? result : undefined};
}
