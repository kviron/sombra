import {useEffect, useRef, useState} from 'react';
import type {SteamWorkshopItem, SteamWorkshopSort, WorkshopKind} from '@/shared/types';
import {workshopService} from './workshop-service';
import {workshopKinds} from './catalog';
import {remoteCatalogCache, scopedCatalogKey} from './workshop-catalog-cache';

export const workshopSorts = [
 {value: 'relevance', label: 'По умолчанию'},
 {value: 'recent', label: 'Новые'},
 {value: 'updated', label: 'Недавно обновлены'},
 {value: 'subscribed', label: 'По подписчикам'},
 {value: 'trending', label: 'В тренде'},
 {value: 'rated', label: 'По оценке'}
] as const;
const MIN_SEARCH_GAP = 2100;
const MAX_RESULTS = 96;

type Results = {key: string; items: SteamWorkshopItem[]; cursor?: string; error?: string};

const SEARCH_DEBOUNCE_MS = 350;

export function useWorkshopQuery(enabled: boolean) {
 const [draft, setDraft] = useState('');
 const [query, setQuery] = useState('');
 const [expanded, setExpanded] = useState(false);
 const timer = useRef<number | undefined>(undefined);
 const clearTimer = () => window.clearTimeout(timer.current);

 useEffect(() => {
  const reset = () => {
   clearTimer();
   setDraft('');
   setQuery('');
   setExpanded(false);
  };
  window.addEventListener('authchange', reset);
  return () => {
   clearTimer();
   window.removeEventListener('authchange', reset);
  };
 }, []);

 useEffect(() => {
  if (!enabled || draft.trim() === query) return;
  timer.current = window.setTimeout(() => setQuery(draft.trim()), SEARCH_DEBOUNCE_MS);
  return clearTimer;
 }, [draft, enabled, query]);

 return {
  draft,
  setDraft,
  query,
  expanded,
  setExpanded,
  commit: () => {
   clearTimer();
   setQuery(draft.trim());
  }
 };
}

export function useWorkshopSearch(enabled: boolean, cacheScope?: string) {
 const [availability, setAvailability] = useState<'checking' | 'ready' | 'off' | 'error'>('checking');
 const [supportsFilters, setSupportsFilters] = useState(false);
 const {draft, setDraft, query, expanded, setExpanded, commit} = useWorkshopQuery(enabled);
 const [kind, setKind] = useState('all');
 const [sort, setSort] = useState('relevance');
 const [epoch, setEpoch] = useState(0);
 const authVersion = useRef(0);
 const [retry, setRetry] = useState(0);
 const [results, setResults] = useState<Results>();
 const [page, setPage] = useState<{key: string; cursor: string}>();
 const lastSearch = useRef(Number.NEGATIVE_INFINITY);
 const queryKey = JSON.stringify([query, kind, sort, epoch]);
 const cursor = page?.key === queryKey ? page.cursor : undefined;
 const visible = results?.key === queryKey ? results : undefined;
 const remoteKey = scopedCatalogKey('remote', cacheScope ?? '', query, kind, sort);
 const pendingFirstPage = availability === 'checking' || (availability === 'ready' && !visible);
 // Keep the last grid visible while fetching a replacement, but never offer its old page cursor.
 const warm = pendingFirstPage && cacheScope ? remoteCatalogCache.get(remoteKey) : undefined;
 const items = visible?.items ?? (pendingFirstPage ? (warm ?? results?.items) : undefined) ?? [];
 useEffect(() => {
  const reset = () => {
   authVersion.current += 1;
   setEpoch(authVersion.current);
   lastSearch.current = Number.NEGATIVE_INFINITY;
   setAvailability('checking');
   setSupportsFilters(false);
   setResults(undefined);
   setPage(undefined);
   setKind('all');
   setSort('relevance');
  };
  window.addEventListener('authchange', reset);
  return () => window.removeEventListener('authchange', reset);
 }, []);
 useEffect(() => {
  if (!enabled) return;
  let active = true;
  const stillCurrent = () => active && epoch === authVersion.current;
  void workshopService
   .status()
   .then(result => {
    if (!stillCurrent()) return;
    setSupportsFilters(result.catalogFilters === true);
    setAvailability(result.configured ? 'ready' : 'off');
   })
   .catch(() => {
    if (stillCurrent()) setAvailability('error');
   });
  return () => {
   active = false;
  };
 }, [enabled, epoch]);

 useEffect(() => {
  if (!enabled || availability !== 'ready') return;
  let active = true;
  const stillCurrent = () => active && epoch === authVersion.current;
  const timer = window.setTimeout(
   () => {
    lastSearch.current = performance.now();
    void workshopService
     .search({
      query,
      ...(supportsFilters
       ? {kind: kind === 'all' ? undefined : (kind as WorkshopKind), sort: sort as SteamWorkshopSort, cursor}
       : {})
     })
     .then(result => {
      if (!stillCurrent()) return;
      if (!result.configured) {
       setAvailability('off');
       return;
      }
      if (cacheScope && !cursor) remoteCatalogCache.set(remoteKey, result.items.slice(0, MAX_RESULTS));
      setResults(previous => {
       const items = cursor && previous?.key === queryKey ? previous.items : [];
       const distinct = new Map([...items, ...result.items].map(item => [item.id, item]));
       return {
        key: queryKey,
        items: [...distinct.values()].slice(0, MAX_RESULTS),
        cursor:
         distinct.size < MAX_RESULTS && result.nextCursor !== cursor ? (result.nextCursor ?? undefined) : undefined
       };
      });
     })
     .catch(reason => {
      if (!stillCurrent()) return;
      setResults(previous => ({
       key: queryKey,
       items:
        cursor && previous?.key === queryKey
         ? previous.items
         : cacheScope
           ? (remoteCatalogCache.get(remoteKey) ?? [])
           : [],
       cursor: cursor && previous?.key === queryKey ? cursor : undefined,
       error: reason instanceof Error ? reason.message : String(reason)
      }));
     });
   },
   Math.max(0, MIN_SEARCH_GAP - (performance.now() - lastSearch.current))
  );
  return () => {
   active = false;
   window.clearTimeout(timer);
  };
 }, [availability, cacheScope, cursor, enabled, epoch, kind, query, queryKey, remoteKey, retry, sort, supportsFilters]);

 function submit() {
  commit();
  if (draft.trim() === query && visible?.error && !cursor) setRetry(attempt => attempt + 1);
 }

 return {
  availability,
  supportsFilters,
  draft,
  setDraft,
  expanded,
  setExpanded,
  kind,
  sort,
  visible,
  items,
  pendingFirstPage,
  cursor,
  submit,
  selectKind(value: string) {
   if (workshopKinds.some(option => option.value === value)) setKind(value);
  },
  selectSort(value: string) {
   if (workshopSorts.some(option => option.value === value)) setSort(value);
  },
  nextPage() {
   if (!visible?.cursor) return;
   if (cursor === visible.cursor) {
    if (visible.error) setRetry(attempt => attempt + 1);
    return;
   }
   setPage({key: queryKey, cursor: visible.cursor});
  }
 };
}
