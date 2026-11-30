import {api} from '@/shared/api/api';
import type {GifItem} from '@/shared/types/gifs';

const pending = new Map<string, Promise<GifItem | null>>();

export const gifService = {
 async search(query: string) {
  const {items} = await api.gif.search<{items: GifItem[]}>({query});
  return items;
 },
 resolve(link: string) {
  const existing = pending.get(link);
  if (existing) return existing;
  const request = api.gif.resolve<GifItem | null>({link}).finally(() => pending.delete(link));
  pending.set(link, request);
  return request;
 }
};
