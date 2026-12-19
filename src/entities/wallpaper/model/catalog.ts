import type {CatalogItem, WorkshopKind} from '@/shared/types';

export const FAVORITES = 'sombra.wallpaper.catalog.favorites.v1';
export const PAGE_SIZE = 8;
export const workshopKinds = [
 {value: 'all', label: 'Все типы'},
 {value: 'video', label: 'Видео'},
 {value: 'image', label: 'Картинки'},
 {value: 'web', label: 'Веб'},
 {value: 'scene', label: 'Сцены'}
] as const;

export const workshopKindLabels = {video: 'Видео', image: 'Картинка', web: 'Веб', scene: 'Сцена'} as const;

function asKind(value?: string | null): WorkshopKind | undefined {
 switch (value?.trim().toLowerCase()) {
  case 'video':
   return 'video';
  case 'image':
  case 'picture':
   return 'image';
  case 'web':
   return 'web';
  case 'scene':
   return 'scene';
 }
}

export function workshopKind(kind: string | undefined, tags: string[], importKind?: string | null) {
 return asKind(kind) ?? tags.map(asKind).find(Boolean) ?? asKind(importKind);
}
export function filterCatalog(items: CatalogItem[], query: string, type: string, tag: string, favorites?: Set<string>) {
 const search = query.trim().toLocaleLowerCase();
 return items.filter(
  item =>
   (!favorites || favorites.has(item.id)) &&
   (type === 'all' || workshopKind(item.kind, item.tags, item.importKind) === type) &&
   (tag === 'all' || item.tags.includes(tag)) &&
   (!search || [item.title, item.id, ...item.tags].some(text => text.toLocaleLowerCase().includes(search)))
 );
}
export function readFavorites(raw: string | null) {
 try {
  const values: unknown = JSON.parse(raw ?? '[]');
  return new Set(
   Array.isArray(values)
    ? values.filter((x): x is string => typeof x === 'string' && /^[1-9]\d{0,19}$/.test(x)).slice(0, 400)
    : []
  );
 } catch {
  return new Set<string>();
 }
}
export const workshopBrowse = (query: string) => {
 const url = new URL('https://steamcommunity.com/workshop/browse/');
 url.searchParams.set('appid', '431960');
 if (query.trim()) url.searchParams.set('searchtext', query.trim());
 return url.href;
};
export const workshopItem = (id: string) => {
 const url = new URL('https://steamcommunity.com/sharedfiles/filedetails/');
 url.searchParams.set('id', id);
 return url.href;
};
