export type WallpaperAsset = {id: string; mime: string; source: 'desktop'};
export type CatalogItem = {
 id: string;
 title: string;
 kind: string;
 tags: string[];
 importKind: 'video' | 'image' | 'preview' | null;
 previewMime: 'image/png' | 'image/jpeg' | 'image/webp' | null;
};
export type WallpaperCatalog = {folder: string; items: CatalogItem[]; limited: boolean};

export type SteamWorkshopItem = {id: string; title: string; tags: string[]; previewUrl: string | null};
export type SteamWorkshopResults = {configured: boolean; items: SteamWorkshopItem[]};
