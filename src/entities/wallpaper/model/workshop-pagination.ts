import type {SteamWorkshopItem} from '@/shared/types';

export type WorkshopSelection<T> = {value: T; revision: number};
export function changeWorkshopSelection<T>(previous: WorkshopSelection<T>, value: T): WorkshopSelection<T> {
 return previous.value === value ? previous : {value, revision: previous.revision + 1};
}

export type WorkshopPages = {
 key: string;
 items: SteamWorkshopItem[];
 seen: ReadonlySet<string>;
 requested?: string;
 cursor?: string;
 attempt: number;
 error?: string;
};

export function workshopQueryKey(
 query: WorkshopSelection<string>,
 kind: WorkshopSelection<string>,
 sort: WorkshopSelection<string>,
 epoch: number,
 scope?: string,
 supportsFilters = false
) {
 return JSON.stringify([query, kind, sort, epoch, scope, supportsFilters]);
}

export function mergeWorkshopPage(
 previous: WorkshopPages | undefined,
 key: string,
 requested: string | undefined,
 attempt: number,
 result: {items: SteamWorkshopItem[]; nextCursor?: string | null}
): WorkshopPages {
 const continuing = !!requested && previous?.key === key;
 const items = continuing ? previous.items : [];
 const seen = new Set(continuing ? previous.seen : []);
 if (requested) seen.add(requested);
 const distinct = new Map([...items, ...result.items].map(item => [item.id, item]));
 const next = result.nextCursor || undefined;
 const repeated = !!next && seen.has(next);
 return {
  key,
  items: [...distinct.values()],
  seen,
  requested,
  attempt,
  cursor: repeated ? requested : next,
  ...(repeated ? {error: 'Steam вернул повторную страницу. Попробуйте ещё раз.'} : {})
 };
}

export function failWorkshopPage(
 previous: WorkshopPages | undefined,
 key: string,
 requested: string | undefined,
 attempt: number,
 error: string,
 warm: SteamWorkshopItem[] = []
): WorkshopPages {
 const continuing = !!requested && previous?.key === key;
 return {
  key,
  items: continuing ? previous.items : warm,
  seen: continuing ? previous.seen : new Set(),
  requested,
  cursor: requested,
  attempt,
  error
 };
}
