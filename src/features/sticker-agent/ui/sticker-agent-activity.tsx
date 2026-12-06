import {BookOpen, ImagePlus, Search, Wrench} from 'lucide-react';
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
 status,
 progress
}: {
 steps?: StickerAgentState['steps'];
 status?: StickerRunStatus;
 progress?: StickerAgentState['seriesProgress'];
}) {
 if (!steps.length && (!status || status === 'complete')) return null;
 const running = status === 'running';
 const events = stickerActivitySteps(steps, running);
 const entries = events.map(event => {
  const tool = tools[event.name as keyof typeof tools] ?? {label: event.name, icon: Wrench};
  return {id: event.id, label: tool.label, icon: tool.icon, status: event.status, chip: stepLabels[event.status]};
 });
 const active = [...events].reverse().find(step => step.status === 'running');
 const statusLabel = running
  ? progress
    ? `Готово ${progress.completed} из ${progress.total}`
    : active
      ? (tools[active.name as keyof typeof tools]?.label ?? active.name)
      : events.length
        ? 'Подготовка результата'
        : 'Подготовка запроса'
  : status
    ? runLabels[status]
    : 'Шаги агента';
 return <RunActivity status={status} statusLabel={statusLabel} entries={entries} />;
}
