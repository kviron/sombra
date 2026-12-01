export type CacheInfo = {
 enabled: boolean;
 limitMiB: number;
 bytes: number;
 files: number;
 /** Native desktop storage only; browser IndexedDB has no user-selectable directory. */
 directory?: {path: string; custom: boolean};
};
