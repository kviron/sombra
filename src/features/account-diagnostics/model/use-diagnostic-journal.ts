import {useEffect, useMemo, useRef, useState} from 'react';
import {useStore} from 'zustand';
import {diagnosticsService} from '@/shared/api';
import {createDiagnosticJournalModel} from './diagnostic-journal';
import {filterJournal, type DiagnosticEntry, type JournalTab} from './diagnostic-journal-rules';

const readEntries = () => diagnosticsService.list<DiagnosticEntry>();
const clearEntries = () => diagnosticsService.clear();

type Options = {
 read?: () => Promise<DiagnosticEntry[]>;
 clear?: () => Promise<void>;
 available?: boolean;
};

/**
 * Единственное место, где живёт логика журнала диагностики: чтение, очистка, копирование
 * и скачивание. Компонент получает готовые данные и колбэки.
 */
export function useDiagnosticJournal({
 read = readEntries,
 clear = clearEntries,
 available = diagnosticsService.available()
}: Options = {}) {
 const [model] = useState(() => createDiagnosticJournalModel());
 const {phase, entries, feedback} = useStore(model.store);
 const [tab, setTab] = useState<JournalTab>('all');
 const [query, setQuery] = useState('');
 const visibleEntries = useMemo(() => filterJournal(entries ?? [], tab, query), [entries, tab, query]);
 const alive = useRef(true);

 useEffect(() => {
  alive.current = true;
  return () => {
   alive.current = false;
  };
 }, []);

 useEffect(() => {
  if (!available) return;
  void model.actions.load({read, isAlive: () => alive.current});
 }, [model, available, read]);

 const refresh = () => {
  if (!available) return;
  void model.actions.refresh({read, isAlive: () => alive.current});
 };

 return {
  phase,
  entries,
  visibleEntries,
  tab,
  setTab,
  query,
  setQuery,
  feedback,
  available,
  loading: available && phase === 'loading',
  refresh,
  copy: () => void model.actions.copy(visibleEntries, {isAlive: () => alive.current}),
  download: () => model.actions.download(visibleEntries),
  clearJournal: () => void model.actions.clear({clear, read, isAlive: () => alive.current})
 };
}

export type DiagnosticJournalViewModel = ReturnType<typeof useDiagnosticJournal>;
