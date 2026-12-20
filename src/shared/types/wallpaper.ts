export type WallpaperAsset = {
 id: string;
 mime: string;
 source: 'desktop';
 stream?: boolean;
 workshopId?: string;
 rotationKey?: string;
 accent?: string;
};
export type CatalogItem = {
 id: string;
 title: string;
 kind: string;
 tags: string[];
 importKind: 'video' | 'image' | 'preview' | 'scene' | 'web' | null;
 previewMime: 'image/png' | 'image/jpeg' | 'image/webp' | null;
 /** Unix milliseconds for a locally present copy, not its remote publication. */
 addedAt?: number;
 rotationKey?: string;
 managed?: boolean;
 legacy?: boolean;
 retryDownload?: boolean;
 videoIssue?: {reason: 'tooLarge'; bytes: number; limit: number} | {reason: 'missing' | 'unsupported'};
};
export type WallpaperCatalog = {folder: string; items: CatalogItem[]; limited: boolean; external?: boolean};

export type SteamWorkshopItem = {
 id: string;
 title: string;
 tags: string[];
 previewUrl: string | null;
 publishedFileBytes?: number;
 kind?: WorkshopKind | null;
};
export type WorkshopKind = 'video' | 'image' | 'web' | 'scene';
export type SteamWorkshopSort = 'relevance' | 'recent' | 'updated' | 'subscribed' | 'trending' | 'rated';
export type SteamWorkshopQuery = {
 query: string;
 kind?: WorkshopKind | null;
 sort?: SteamWorkshopSort;
 cursor?: string;
};
export type SteamWorkshopResults = {
 configured: boolean;
 items: SteamWorkshopItem[];
 catalogFilters?: boolean;
 nextCursor?: string | null;
};

export type WorkshopDownloaderStatus = 'ready' | 'missing' | 'integrityFailed' | 'unsupported';
export type WorkshopDownloadEvent =
 | {state: 'preparing'}
 | {state: 'sessionNotSaved'}
 | {state: 'qr'; rows: string[]}
 | {state: 'downloading'; percent: number | null};
