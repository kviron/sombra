import {useEffect, useRef, useState} from 'react';
import type {GifItem} from '@/shared/types/gifs';

export type ResolveGif = (link: string) => Promise<GifItem | null>;

export function useGifPreview(link: string, resolve: ResolveGif) {
 const ref = useRef<HTMLDivElement>(null);
 const [visible, setVisible] = useState(false);
 const [result, setResult] = useState<{link: string; item: GifItem | null}>();

 useEffect(() => {
  if (!ref.current) return;
  const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {rootMargin: '100px'});
  observer.observe(ref.current);
  return () => observer.disconnect();
 }, []);

 useEffect(() => {
  if (!visible || result?.link === link) return;
  let active = true;
  void resolve(link)
   .then(item => {
    if (active) setResult({link, item});
   })
   .catch(() => {
    if (active) setResult({link, item: null});
   });
  return () => {
   active = false;
  };
 }, [link, resolve, result?.link, visible]);

 return {ref, visible, result: result?.link === link ? result.item : undefined};
}
