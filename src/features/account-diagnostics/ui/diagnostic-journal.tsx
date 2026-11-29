import {Tabs} from 'radix-ui';
import {Copy, Download, RefreshCw, Search, Trash2} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {useDiagnosticJournal} from '../model/use-diagnostic-journal';
import {NetworkJournal} from './network-journal';
import {
 entryLabel,
 isDiagnosticError,
 journalTimestamp,
 type DiagnosticEntry,
 type JournalTab
} from '../model/diagnostic-journal-rules';
import './diagnostic-journal.css';

export type {DiagnosticEntry} from '../model/diagnostic-journal-rules';

const tabs = [
 {id: 'all', label: 'Все'},
 {id: 'errors', label: 'Ошибки'},
 {id: 'events', label: 'События'},
 {id: 'requests', label: 'Запросы'}
] as const;

function LogLine({entry}: {entry: DiagnosticEntry}) {
 const error = isDiagnosticError(entry);
 return (
  <span
   className="journal-log-line"
   data-severity={error ? 'error' : 'event'}
   title={entryLabel(entry.operation, entry.category)}
  >
   <span className="journal-log-time">{journalTimestamp(entry.time)}</span>
   {'  '}
   <span className="journal-log-level">{error ? '[ERROR]' : '[INFO] '}</span>
   {'  '}
   <span className="journal-log-source">{entry.source}</span>
   {'  '}
   <span className="journal-log-operation">{entry.operation}</span>
   {'  '}
   <span className="journal-log-category">{entry.category}</span>
   {entry.status !== null && (
    <span className="journal-log-status">
     {'  HTTP '}
     {entry.status}
    </span>
   )}
  </span>
 );
}

export function DiagnosticJournal({
 read,
 clear,
 available
}: {
 read?: () => Promise<DiagnosticEntry[]>;
 clear?: () => Promise<void>;
 available?: boolean;
}) {
 const model = useDiagnosticJournal({read, clear, available});
 const network = model.tab === 'requests';
 const {phase, entries, visibleEntries, feedback, loading} = model;
 const emptyText = !model.available
  ? 'Журнал доступен в настольной Sombra.'
  : loading
    ? 'Загрузка журнала…'
    : phase === 'failed' && !entries
      ? 'Не удалось прочитать журнал. Нажмите «Обновить».'
      : entries?.length
        ? 'По выбранным фильтрам записей нет.'
        : 'За последние 48 часов записей нет.';
 return (
  <section className="diagnostic-journal" aria-labelledby="diagnostic-journal-heading">
   <h2 id="diagnostic-journal-heading" className="sr-only">
    Журнал логирования
   </h2>
   <Tabs.Root value={model.tab} onValueChange={value => model.setTab(value as JournalTab)}>
    <div className="journal-console border-border bg-card rounded-xl border">
     <div className="journal-toolbar border-border flex flex-wrap items-center justify-between gap-2 border-b px-2 py-2">
      <Tabs.List className="bg-muted flex flex-wrap gap-0.5 rounded-lg p-0.5" aria-label="Категория записей">
       {tabs.map(tab => (
        <Tabs.Trigger
         key={tab.id}
         value={tab.id}
         className="text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground focus-visible:ring-ring hover:text-foreground rounded-md px-2.5 py-1.5 text-xs font-medium outline-none focus-visible:ring-2"
        >
         {tab.label}
        </Tabs.Trigger>
       ))}
      </Tabs.List>
      {!network && (
       <div className="flex items-center gap-0.5">
        <TooltipLabel content="Обновить журнал">
         <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Обновить журнал"
          disabled={!model.available || loading}
          onClick={model.refresh}
         >
          <RefreshCw />
         </Button>
        </TooltipLabel>
        <TooltipLabel content="Копировать видимые записи">
         <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Копировать видимые записи"
          disabled={!visibleEntries.length}
          onClick={model.copy}
         >
          <Copy />
         </Button>
        </TooltipLabel>
        <TooltipLabel content="Скачать видимые записи">
         <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Скачать видимые записи"
          disabled={!visibleEntries.length}
          onClick={model.download}
         >
          <Download />
         </Button>
        </TooltipLabel>
        <TooltipLabel content="Очистить весь журнал">
         <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Очистить весь журнал"
          disabled={!model.available || !entries?.length || loading}
          onClick={model.clearJournal}
         >
          <Trash2 />
         </Button>
        </TooltipLabel>
       </div>
      )}
     </div>
     {network ? (
      <Tabs.Content value="requests" className="outline-none" tabIndex={-1}>
       <NetworkJournal available={model.available} />
      </Tabs.Content>
     ) : (
      <>
       <div className="border-border flex items-center gap-2 border-b px-3 py-2">
        <Search className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
        <Input
         type="search"
         aria-label="Поиск по журналу"
         placeholder="Поиск по журналу"
         value={model.query}
         onChange={event => model.setQuery(event.currentTarget.value)}
         disabled={!model.available}
        />
       </div>
       <Tabs.Content value={model.tab} className="outline-none" tabIndex={-1}>
        <div className="journal-log-scroll bg-background" role="region" aria-label="Строки журнала" tabIndex={0}>
         {visibleEntries.length ? (
          <pre className="journal-log-text">
           <code>
            {visibleEntries.map((entry, index) => (
             <LogLine key={`${entry.time}-${entry.operation}-${index}`} entry={entry} />
            ))}
           </code>
          </pre>
         ) : (
          <div
           className="text-muted-foreground px-3 py-4 text-sm"
           role={phase === 'failed' && !entries ? 'alert' : 'status'}
          >
           {emptyText}
          </div>
         )}
        </div>
       </Tabs.Content>
       <div className="border-border text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs">
        <span>{entries ? `${visibleEntries.length} из ${entries.length} записей` : 'Журнал диагностики'}</span>
        <span>Последние 48 часов</span>
       </div>
      </>
     )}
    </div>
   </Tabs.Root>
   {!network && phase === 'failed' && entries && (
    <p className="mt-2 text-sm" role="alert">
     Не удалось обновить журнал. Показаны ранее загруженные записи.
    </p>
   )}
   {!network && feedback && (
    <p className="text-muted-foreground mt-2 text-sm" role="status">
     {feedback}
    </p>
   )}
  </section>
 );
}
