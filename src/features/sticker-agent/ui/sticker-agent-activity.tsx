import {BookOpen, Check, CircleAlert, ImagePlus, Search, Square, Wrench} from 'lucide-react';
import type {StickerAgentState} from '@/shared/types';
import {stickerActivitySteps, type StickerRunStatus, type StickerStepStatus} from '../model/sticker-run-activity';
import {RunActivity} from './elements/run-activity';

const tools = {
 tool_search: {label: 'Поиск инструментов', icon: Search},
 'tool_call · read_sticker_pack': {label: 'Чтение стикерпака', icon: BookOpen},
 'tool_call · inspect_stickers': {label: 'Просмотр референсов', icon: Search},
 'tool_call · draft_stickers': {label: 'Подготовка вариантов', icon: ImagePlus},
 'Генерация изображения': {label: 'Генерация изображения', icon: ImagePlus}
};

const runLabels = {
 complete: 'Шаги агента',
 cancelled: 'Запрос остановлен',
 error: 'Генерация не завершилась',
 'requires-action': 'Ожидает подтверждения'
};

const stepLabels: Record<StickerStepStatus, string> = {
 running: 'В процессе',
 done: 'Готово',
 error: 'Ошибка',
 interrupted: 'Прервано'
};

export function StickerAgentActivity({
 steps = [],
 status
}: {
 steps?: StickerAgentState['steps'];
 status?: StickerRunStatus;
}) {
 if (!steps.length && (!status || status === 'complete')) return null;
 const running = status === 'running';
 const events = stickerActivitySteps(steps, running);
 const entries = events.map(event => {
  const tool = tools[event.name as keyof typeof tools] ?? {label: event.name, icon: Wrench};
  const Icon = tool.icon;
  const StatusIcon =
   event.status === 'done'
    ? Check
    : event.status === 'error'
      ? CircleAlert
      : event.status === 'interrupted'
        ? Square
        : undefined;
  return {
   id: event.id,
   content: (
    <div
     className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"
     data-step-status={event.status}
    >
     <span className="text-foreground flex min-w-0 items-center gap-2 wrap-anywhere">
      <Icon aria-hidden="true" className="text-muted-foreground size-3.5 shrink-0" />
      {tool.label}
     </span>
     <span
      className="bg-muted text-muted-foreground data-[error=true]:text-destructive inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]"
      data-error={event.status === 'error'}
     >
      {StatusIcon && <StatusIcon aria-hidden="true" className="size-3" />}
      {stepLabels[event.status]}
     </span>
    </div>
   )
  };
 });
 const active = [...events].reverse().find(step => step.status === 'running');
 const statusLabel = running
  ? active
    ? (tools[active.name as keyof typeof tools]?.label ?? active.name)
    : events.length
      ? 'Подготовка результата'
      : 'Подготовка запроса'
  : status
    ? runLabels[status]
    : 'Шаги агента';
 return <RunActivity status={status} statusLabel={statusLabel} entries={entries} />;
}
