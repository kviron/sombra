import type {CatalogItem} from '@/shared/types';

export const FAVORITES = 'sombra.wallpaper.catalog.favorites.v1';
export const PAGE_SIZE = 8;
export function filterCatalog(items: CatalogItem[], query: string, type: string, tag: string, favorites?: Set<string>) {
 const search = query.trim().toLocaleLowerCase();
 return items.filter(
  item =>
   (!favorites || favorites.has(item.id)) &&
   (type === 'all' || item.importKind === type || (type === 'unsupported' && !item.importKind)) &&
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
