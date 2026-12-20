import type {CatalogItem, WallpaperCatalog} from '@/shared/types';

const rank = (item: CatalogItem) =>
 item.importKind === 'image' || item.importKind === 'video' || item.importKind === 'scene' || item.importKind === 'web'
  ? 2
  : item.importKind === 'preview'
    ? 1
    : 0;

export function mergeCompletedWorkshopItem(catalog: WallpaperCatalog | null, item?: CatalogItem) {
 if (!item) return catalog;
 if (!catalog) return {folder: 'Загрузки Sombra', items: [item], limited: false, external: false};
 const index = catalog.items.findIndex(entry => entry.id === item.id);
 if (index >= 0 && rank(catalog.items[index]) >= rank(item)) return catalog;
 const items = [...catalog.items];
 if (index >= 0) items[index] = item;
 else items.push(item);
 return {...catalog, items};
}

export function recordCompletedWorkshopItem(items: CatalogItem[], item: CatalogItem) {
 return [...items.filter(entry => entry.id !== item.id), item].slice(-24);
}

export function forgetObservedWorkshopItems(items: CatalogItem[], snapshot: WallpaperCatalog | null) {
 const remaining = items.filter(
  item =>
   !snapshot?.items.some(
    entry => entry.id === item.id && entry.kind === item.kind && entry.title === item.title && rank(entry) >= rank(item)
   )
 );
 return remaining.length === items.length ? items : remaining;
}

export function overlayCompletedWorkshopItems(snapshot: WallpaperCatalog | null, items: CatalogItem[]) {
 return items.reduce((catalog, item) => mergeCompletedWorkshopItem(catalog, item), snapshot);
}
