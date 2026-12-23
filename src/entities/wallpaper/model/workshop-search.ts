import {useEffect, useRef, useState} from 'react';
import type {SteamWorkshopSort, WorkshopKind} from '@/shared/types';
import {workshopService} from './workshop-service';
import {workshopKinds} from './catalog';
import {remoteCatalogCache, scopedCatalogKey} from './workshop-catalog-cache';
import {
 changeWorkshopSelection,
 failWorkshopPage,
 mergeWorkshopPage,
 workshopQueryKey,
 type WorkshopPages
} from './workshop-pagination';

export const workshopSorts = [
 {value: 'relevance', label: 'По умолчанию'},
 {value: 'recent', label: 'Новые'},
 {value: 'updated', label: 'Недавно обновлены'},
 {value: 'subscribed', label: 'По подписчикам'},
 {value: 'trending', label: 'В тренде'},
 {value: 'rated', label: 'По оценке'}
] as const;
const MIN_SEARCH_GAP = 2100;

const SEARCH_DEBOUNCE_MS = 350;

export function useWorkshopQuery(enabled: boolean) {
 const [draft, setDraft] = useState('');
 const [applied, setApplied] = useState({value: '', revision: 0});
 const query = applied.value;
 const [expanded, setExpanded] = useState(false);
 const timer = useRef<number | undefined>(undefined);
 const clearTimer = () => window.clearTimeout(timer.current);

 useEffect(() => {
  const reset = () => {
   clearTimer();
   setDraft('');
   setApplied(previous => changeWorkshopSelection(previous, ''));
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
  timer.current = window.setTimeout(
   () => setApplied(previous => changeWorkshopSelection(previous, draft.trim())),
   SEARCH_DEBOUNCE_MS
  );
  return clearTimer;
 }, [draft, enabled, query]);

 return {
  draft,
  setDraft,
  query,
  applied,
  expanded,
  setExpanded,
  commit: () => {
   clearTimer();
   setApplied(previous => changeWorkshopSelection(previous, draft.trim()));
  }
 };
}

export function useWorkshopSearch(enabled: boolean, cacheScope?: string) {
 const [availability, setAvailability] = useState<'checking' | 'ready' | 'off' | 'error'>('checking');
 const [supportsFilters, setSupportsFilters] = useState(false);
 const {draft, setDraft, query, applied, expanded, setExpanded, commit} = useWorkshopQuery(enabled);
 const [kindSelection, setKind] = useState({value: 'all', revision: 0});
 const [sortSelection, setSort] = useState({value: 'relevance', revision: 0});
 const kind = kindSelection.value,
  sort = sortSelection.value;
 const [epoch, setEpoch] = useState(0);
 const authVersion = useRef(0);
 const [retry, setRetry] = useState(0);
 const [results, setResults] = useState<WorkshopPages>();
 const [page, setPage] = useState<{key: string; cursor: string}>();
 const lastSearch = useRef(Number.NEGATIVE_INFINITY);
 const queryKey = workshopQueryKey(applied, kindSelection, sortSelection, epoch, cacheScope, supportsFilters);
 const cursor = page?.key === queryKey ? page.cursor : undefined;
 const visible = results?.key === queryKey ? results : undefined;
 const remoteKey = scopedCatalogKey('remote', cacheScope ?? '', query, kind, sort);
 const pagePending = !visible || visible.requested !== cursor || visible.attempt !== retry;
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
   setKind(previous => changeWorkshopSelection(previous, 'all'));
   setSort(previous => changeWorkshopSelection(previous, 'relevance'));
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
      if (cacheScope && !cursor) remoteCatalogCache.set(remoteKey, result.items);
      setResults(previous =>
       mergeWorkshopPage(
        previous,
        queryKey,
        cursor,
        retry,
        supportsFilters ? result : {...result, nextCursor: undefined}
       )
      );
     })
     .catch(reason => {
      if (!stillCurrent()) return;
      setResults(previous =>
       failWorkshopPage(
        previous,
        queryKey,
        cursor,
        retry,
        reason instanceof Error ? reason.message : String(reason),
        cacheScope ? remoteCatalogCache.get(remoteKey) : undefined
       )
      );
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
  if (draft.trim() === query && visible?.error && !cursor && !pagePending) setRetry(attempt => attempt + 1);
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
  pagePending,
  cursor,
  submit,
  selectKind(value: string) {
   if (workshopKinds.some(option => option.value === value))
    setKind(previous => changeWorkshopSelection(previous, value));
  },
  selectSort(value: string) {
   if (workshopSorts.some(option => option.value === value))
    setSort(previous => changeWorkshopSelection(previous, value));
  },
  nextPage() {
   if (!visible || pagePending) return;
   if (visible.error) {
    setRetry(attempt => attempt + 1);
    return;
   }
   if (!visible.cursor || cursor === visible.cursor) return;
   setPage({key: queryKey, cursor: visible.cursor});
  }
 };
}
