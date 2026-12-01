import {Activity, Clock, Code, Image, MessageSquareText, Search, Wrench} from 'lucide-react';
import type {AgentDetailMode, BotTraceEvent} from '@/shared/types';
import {
 Trace,
 TraceCollapsible,
 TraceCollapsibleContent,
 TraceCollapsibleTrigger,
 TraceIcon,
 TraceLine,
 TraceTitle
} from '@/shared/ui/trace';

const actionLabels = new Map([
 ['thinking', {label: 'Подготовка ответа', icon: MessageSquareText}],
 ['tool', {label: 'Использование инструмента', icon: Wrench}],
 ['image', {label: 'Генерация изображения', icon: Image}],
 ['search', {label: 'Поиск информации', icon: Search}],
 ['code', {label: 'Работа с кодом', icon: Code}],
 ['waiting', {label: 'Ожидание ответа сервиса', icon: Clock}]
]);

const toolLabels: Record<string, string> = {
 sombra_gif_search: 'Поиск GIF',
 sombra_gif_inspect: 'Просмотр GIF',
 sombra_gif_send: 'Отправка GIF',
 web_search: 'Поиск в интернете',
 web_extract: 'Чтение страницы',
 vision_analyze: 'Просмотр изображения',
 image_generate: 'Создание изображения',
 video_generate: 'Создание видео',
 terminal: 'Терминал',
 read_file: 'Чтение файла',
 write_file: 'Запись файла'
};

export function BotActivityTrace({
 activities,
 events,
 mode = 'none'
}: {
 activities?: string[];
 events?: BotTraceEvent[];
 mode?: AgentDetailMode;
}) {
 if (mode === 'none') return null;
 const records = Array.isArray(events) ? events.slice(0, 64) : [];
 const steps = Array.isArray(activities) ? activities.slice(0, 12).flatMap(code => actionLabels.get(code) ?? []) : [];
 if (!records.length && !steps.length) return null;
 return (
  <Trace className="mb-1">
   <TraceCollapsible>
    <TraceCollapsibleTrigger>
     <TraceLine className="gap-1.5 text-xs">
      <TraceIcon>
       <Activity className="size-3.5" />
      </TraceIcon>
      <TraceTitle>Действия</TraceTitle>
     </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="mt-1 max-h-[320px] overflow-y-auto overscroll-contain pr-2 pl-2.5 [overflow-wrap:anywhere]">
     <Trace className="gap-1">
      {records.map(event =>
       event.kind === 'reasoning' ? (
        <div key={event.id} className="min-w-0 text-xs">
         <div className="text-muted-foreground flex items-center gap-1.5">
          <MessageSquareText className="size-3.5 shrink-0" />
          Размышление
         </div>
         <p className={mode === 'brief' ? 'line-clamp-3 whitespace-pre-wrap' : 'whitespace-pre-wrap'}>{event.text}</p>
        </div>
       ) : mode === 'detailed' ? (
        <details key={event.id} className="min-w-0 text-xs">
         <summary className="cursor-pointer py-1">
          {toolLabels[event.name || ''] || 'Вызов инструмента'}{' '}
          <span className="text-muted-foreground">
           {event.name} ·{' '}
           {event.status === 'running' ? 'выполняется' : event.status === 'error' ? 'ошибка' : 'завершён'}
          </span>
         </summary>
         <div className="space-y-2 border-l pl-3">
          <div>
           <span className="text-muted-foreground">Аргументы</span>
           <pre className="m-0 max-w-full font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">
            {traceJson(event.arguments)}
           </pre>
          </div>
          <div>
           <span className="text-muted-foreground">Ответ</span>
           <pre className="m-0 max-w-full font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">
            {event.status === 'running' ? 'Ожидание ответа…' : traceJson(event.result)}
           </pre>
          </div>
         </div>
        </details>
       ) : (
        <TraceLine key={event.id} className="gap-1.5 text-xs">
         <TraceIcon>
          <Wrench className="size-3.5" />
         </TraceIcon>
         <TraceTitle>
          {toolLabels[event.name || ''] || event.name || 'Инструмент'}
          {toolLabels[event.name || ''] ? ` · ${event.name}` : ''}
         </TraceTitle>
        </TraceLine>
       )
      )}
      {!records.length &&
       steps.map(({label, icon: Icon}, index) => (
        <TraceLine key={index} className="gap-1.5 text-xs">
         <TraceIcon>
          <Icon className="size-3.5" />
         </TraceIcon>
         <TraceTitle>{label}</TraceTitle>
        </TraceLine>
       ))}
     </Trace>
    </TraceCollapsibleContent>
   </TraceCollapsible>
  </Trace>
 );
}

function traceJson(value: unknown) {
 if (value === undefined) return 'Нет данных';
 return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}
