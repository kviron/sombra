import {Activity, Clock, Code, Image, MessageSquareText, Search, Wrench} from 'lucide-react';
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

export function BotActivityTrace({activities}: {activities?: string[]}) {
 if (!Array.isArray(activities)) return null;
 const steps = activities.slice(0, 12).flatMap(code => actionLabels.get(code) ?? []);
 if (!steps.length) return null;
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
    <TraceCollapsibleContent className="mt-1 pl-2.5">
     <Trace className="gap-1">
      {steps.map(({label, icon: Icon}, index) => (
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
