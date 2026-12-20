import type {CatalogItem, SteamWorkshopItem, WorkshopKind} from '@/shared/types';

const formatSize = new Intl.NumberFormat('ru', {maximumFractionDigits: 2});

export function workshopSize(bytes?: number) {
 if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0) return undefined;
 const units = ['Б', 'КиБ', 'МиБ', 'ГиБ', 'ТиБ'];
 let size = bytes;
 let unit = 0;
 while (size >= 1024 && unit < units.length - 1) {
  size /= 1024;
  unit += 1;
 }
 return formatSize.format(size) + ' ' + units[unit];
}

export function workshopDownloadTip(action: string, publishedFileBytes?: number) {
 const size = workshopSize(publishedFileBytes);
 return size ? action + ' · файл Workshop ' + size : action;
}

export const FAVORITES = 'sombra.wallpaper.catalog.favorites.v1';
export const PAGE_SIZE = 8;
export const INSTALLED_PAGE_SIZE = 12;
const installedTitles = new Intl.Collator('ru', {sensitivity: 'base'});

export function sortInstalledByAdded(items: readonly CatalogItem[]) {
 const time = ({addedAt}: CatalogItem) =>
  typeof addedAt === 'number' && Number.isSafeInteger(addedAt) && addedAt > 0 ? addedAt : 0;
 return [...items].sort(
  (a, b) => time(b) - time(a) || installedTitles.compare(a.title, b.title) || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
 );
}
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

export function workshopKind(kind: string | null | undefined, tags: string[], importKind?: string | null) {
 return asKind(kind) ?? tags.map(asKind).find(Boolean) ?? asKind(importKind);
}
/** A transfer can be pinned across searches, but not across contradictory types. */
export function matchesWorkshopTransferKind(kind: string, remote: SteamWorkshopItem, local?: CatalogItem) {
 return (
  kind === 'all' ||
  ((local && workshopKind(local.kind, local.tags, local.importKind)) ?? workshopKind(remote.kind, remote.tags)) === kind
 );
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
